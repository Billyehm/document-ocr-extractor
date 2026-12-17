# Document OCR Extractor

Snap a document or patient folder, extract selected fields, save scans in the browser, and download a ZIP.

## AI extraction

The app uses AgentRouter with DeepSeek V4.1 Flash through the Vercel server proxy at `/api/agentrouter`. Paste your own AgentRouter API key in API settings and test the connection. The key is saved only in that browser's local storage and sent to the proxy in a request header for each AI call. The proxy does not store the key or the document images. Without a key, or if AI extraction fails, the app falls back to browser OCR.

Model: `deepseek-v4.1-flash`

## Deploy

Deploy on Vercel. The static page is `index.html`; `api/agentrouter.js` is the serverless proxy. No build command is required. Vercel installs the `openai` dependency from `package.json`.
