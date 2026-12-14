# Sheef.github.io

## Clipdrop TikTok downloader

The static interface is in `index.html` and `public/index.html`; the Cloudflare
Worker API is in `worker.js`. The Worker serves the assets in `public/` and
handles `POST /api/download`.

To run locally or deploy, install Wrangler (`npm install --save-dev wrangler`),
configure `RAPIDAPI_ENDPOINT` and `RAPIDAPI_HOST` as Worker variables, and add
the provider key with `npx wrangler secret put RAPIDAPI_KEY`. Set
`ALLOWED_ORIGIN` to the frontend origin in production. Then run `npx wrangler
dev` for local development or `npx wrangler deploy` to publish.

The provider adapter expects a JSON request containing `{ "url": "..." }`.
Update `normalizeProviderResponse()` in `worker.js` to match the chosen
provider's response fields. The downloader requires a provider account and
does not bypass private-video access controls.