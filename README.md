# Shef84.github.io

MediaFlow's pages run in the browser and can be published as a static GitHub Pages site. The optional Python API modules below run separately; they are not required to serve the site.

## TikTok downloader

`tiktok-downloader.html` sends the submitted TikTok URL directly to TikWM's public API from the browser. The request uses `https://tikwm.com/api/?url=...&hd=1`, with `https://www.tikwm.com/api/` as a fallback. No API key is configured or required. TikWM is a third-party service, so availability, rate limits, and browser CORS access may vary.

The page displays the metadata and media links returned by TikWM; it does not remove existing watermarks or attribution. Only save content you own or are authorized to download, and follow TikTok's terms.

## AI chat

`ai-chat.html` calls Pollinations' Classic text endpoint (`https://text.pollinations.ai/openai`) directly from the browser. It requires no API key or backend. This is separate from the newer `gen.pollinations.ai` API, which may require an API key. Classic is a community service and remains subject to provider availability and usage limits.

## YouTube downloader

`youtube-downloader.html` and `youtube-downloader.js` make direct browser requests to a Cobalt API instance. Replace the `https://example.com/` placeholder in `youtube-downloader.js` with an HTTPS instance URL you are authorized to use. The placeholder intentionally prevents requests until configured. Hosted Cobalt instances may require permission, authentication, and CORS support; the site does not provide or proxy an instance.

## GitHub Pages

Publish the repository root as the GitHub Pages source. No build step or external hosting setup is required for the website.

## Optional yt-dlp metadata APIs

The shared `ytdlp_wrapper.py` extracts video metadata without downloading the media. `api_flask.py` and `api_tornado.py` expose the same endpoints:

- `POST /api/info` with JSON `{"url":"https://..."}` or `GET /api/info?url=https%3A%2F%2F...`
- `GET /health`

Create and activate a virtual environment, then install the dependencies from the repository root:

```sh
python -m venv .venv
# macOS/Linux: source .venv/bin/activate
# Windows: .venv\Scripts\activate
python -m pip install -r requirements.txt
```

Run either implementation:

```sh
python api_flask.py   # http://localhost:5000
python api_tornado.py # http://localhost:8888
```

Both APIs enable cross-origin requests for browser clients. CORS is not authentication: do not expose an unauthenticated instance to the public internet without adding access controls and rate limits. The wrapper rejects local/private network destinations; use the API only with videos you own or are authorized to access.
