const OpenAI = require("openai");

const ALLOWED_MODEL = "deepseek-v4.1-flash";
const MAX_IMAGES = 2;
const MAX_IMAGE_CHARS = 4500000;
const MAX_FIELDS = 30;
const buckets = new Map();

function send(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch (_) {
    return false;
  }
}

function rateLimited(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || req.socket?.remoteAddress || "unknown";
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const recent = (buckets.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  buckets.set(ip, recent);
  return recent.length > 60;
}

function cleanFields(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.length > MAX_FIELDS) return null;
  const out = [];
  for (const field of fields) {
    const key = String(field?.key || "").trim();
    const label = String(field?.label || "").trim();
    if (!/^[a-z0-9_]{1,64}$/.test(key) || !label || label.length > 100) return null;
    out.push({ key, label });
  }
  return out;
}

function cleanImages(images) {
  if (!Array.isArray(images) || !images.length || images.length > MAX_IMAGES) return null;
  for (const image of images) {
    if (typeof image !== "string" || image.length > MAX_IMAGE_CHARS) return null;
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(image)) return null;
  }
  return images;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Method not allowed." });
  if (!sameOrigin(req)) return send(res, 403, { error: "Cross-origin requests are not allowed." });
  if (rateLimited(req)) return send(res, 429, { error: "Too many AI requests. Try again later." });

  const apiKey = String(req.headers["x-agentrouter-key"] || "").trim();
  if (!apiKey || apiKey.length < 10 || apiKey.length > 300) {
    return send(res, 400, { error: "Add a valid AgentRouter API key first." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (_) { body = null; }
  }
  if (!body || typeof body !== "object") return send(res, 400, { error: "Invalid request." });

  const model = String(body.model || ALLOWED_MODEL).trim();
  if (model !== ALLOWED_MODEL) return send(res, 400, { error: "Only deepseek-v4.1-flash is enabled." });

  let messages;
  let maxTokens;
  if (body.action === "test") {
    messages = [{ role: "user", content: "Reply with OK" }];
    maxTokens = 512;
  } else if (body.action === "extract") {
    const fields = cleanFields(body.fields);
    const images = cleanImages(body.images);
    if (!fields || !images) return send(res, 400, { error: "Invalid extraction request." });
    const content = [{
      type: "text",
      text:
        "Read the document photo(s) in order and extract the fields below.\n" +
        "Fields (use the exact keys):\n" +
        fields.map((d) => d.key + " = " + d.label).join("\n") +
        "\n\nReturn ONLY valid JSON, no markdown, in this shape:\n" +
        "{\"fields\": {\"<key>\": \"<value or Not found>\"}, \"fullText\": \"<all readable text from the photo(s), line by line>\"}\n" +
        "Use \"Not found\" for any field that is not clearly readable. Do not guess values. Keep dates, numbers and names exactly as written."
    }];
    for (const image of images) content.push({ type: "image_url", image_url: { url: image } });
    messages = [{ role: "user", content }];
    maxTokens = 8192;
  } else {
    return send(res, 400, { error: "Unknown action." });
  }

  try {
    const client = new OpenAI({
      apiKey,
      baseURL: "https://agentrouter.org/v1",
      timeout: 55000,
      maxRetries: 0
    });
    if (body.action === "test") {
      const models = await client.models.list();
      const ids = [];
      for await (const item of models) ids.push(item.id);
      if (ids.length && !ids.includes(model)) {
        return send(res, 502, { error: "AgentRouter accepted the key, but " + model + " is not available on it." });
      }
      return send(res, 200, { content: "OK", model, modelsChecked: ids.length });
    }
    const stream = await client.chat.completions.create({
      model,
      messages,
      temperature: 0,
      max_tokens: maxTokens,
      stream: true
    });
    let content = "";
    let reasoning = "";
    let finishReason = null;
    let chunks = 0;
    const deltaKeys = new Set();
    for await (const chunk of stream) {
      chunks += 1;
      const choice = chunk?.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta || choice?.message || {};
      Object.keys(delta).forEach((key) => deltaKeys.add(key));
      if (typeof delta.content === "string") content += delta.content;
      else if (Array.isArray(delta.content)) content += delta.content.map((part) => part?.text || part?.content || "").join("");
      if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
      if (typeof delta.reasoning === "string") reasoning += delta.reasoning;
      if (typeof delta.refusal === "string") content += delta.refusal;
    }
    if (!content.trim() && reasoning.trim()) content = reasoning;
    if (!content.trim()) {
      return send(res, 502, {
        error: "Empty response from AgentRouter. Finish reason: " + (finishReason || "none") + ". Chunks: " + chunks + ". Fields: " + Array.from(deltaKeys).join(", ") + "."
      });
    }
    return send(res, 200, { content, model, finishReason });
  } catch (err) {
    const status = Number(err?.status || err?.response?.status || 502);
    const upstream = String(err?.error?.message || err?.message || "AgentRouter request failed.").slice(0, 300);
    return send(res, status >= 400 && status < 600 ? status : 502, {
      error: "AgentRouter HTTP " + status + ": " + upstream
    });
  }
};

module.exports.config = {
  api: { bodyParser: { sizeLimit: "10mb" } },
  maxDuration: 60
};
