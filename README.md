# Document OCR Extractor

Snap a document or patient folder, extract selected fields, save scans in the browser, and download a ZIP.

## Run locally

Open `index.html` in a browser, or serve the folder with any static file server.

## AI extraction

The app can use AgentRouter with DeepSeek V4.1 Flash for extraction. Open the API settings card in the app, paste your own AgentRouter API key, save it, and test the connection. The key is stored only in that browser's local storage. Without a key, the app falls back to browser OCR.

Base URL: `https://agentrouter.org/v1`
Model: `deepseek-v4.1-flash`

## Deploy

Static site. Deploy the folder as-is on Vercel or any static host. No build step.
