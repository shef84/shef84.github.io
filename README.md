# Shef84.github.io

MediaFlow is a tools site. Most pages run in the browser; the YouTube downloader uses a public Piped API with an optional Flask/yt-dlp backend fallback.

## TikTok downloader

`tiktok-downloader.html` sends the submitted TikTok URL directly to TikWM's public API from the browser. The request uses `https://tikwm.com/api/?url=...&hd=1`, with `https://www.tikwm.com/api/` as a fallback. No API key is configured or required. TikWM is a third-party service, so availability, rate limits, and browser CORS access may vary.

The page displays the metadata and media links returned by TikWM; it does not remove existing watermarks or attribution. Only save content you own or are authorized to download, and follow TikTok's terms.

## Facebook downloader

`facebook-downloader.html` loads its UI and validation from `facebook-handler.js`. It uses the public Cobalt API at `https://api.cobalt.tools/` without a key, then offers available video-quality and audio download options. Public Cobalt responses do not always include a thumbnail or duration, so the page shows an unavailable placeholder when metadata is missing. Configure `customBackendUrl` at the top of `facebook-handler.js` to enable a fallback POST to `<backend>/api/facebook/extract` with `{ "url": "<clean Facebook video URL>" }`. The optional backend should return `{ "ok": true, "data": { "title": "...", "thumbnail": "https://...", "duration": 120, "formats": [{ "key": "hd1080", "url": "https://...", "filename": "video.mp4" }] } }`. No paid API keys are used. Availability and browser CORS support depend on the public service. Only download content you own or are authorized to save, and follow Facebook's terms.

## AI chat

`ai-chat.html` calls Pollinations' Classic text endpoint (`https://text.pollinations.ai/openai`) directly from the browser. It requires no API key or backend. This is separate from the newer `gen.pollinations.ai` API, which may require an API key. Classic is a community service and remains subject to provider availability and usage limits.

## YouTube downloader

`youtube-downloader.html` loads its downloader UI from `youtube-handler.js`. It parses supported YouTube links, then requests metadata and direct stream links from the configured public Piped API instance. If that service fails, it can use the Flask/yt-dlp backend as a fallback. The Piped API host and optional backend URL are configured at the top of `youtube-handler.js`; no API keys are used. Public instances may be unavailable, rate-limited, or subject to their own CORS and privacy policies. Only download content you own or are authorized to save, and follow YouTube's terms.

Run the site and API locally with Python 3.10 or later:

```sh
python -m pip install -r requirements.txt
python app.py
```

Then open `http://127.0.0.1:5000/youtube-downloader.html`. `PORT` controls the local service port, and `CORS_ORIGINS` accepts a comma-separated origin allowlist. The defaults include `https://github.io`, this site's `https://shef84.github.io` origin, and localhost for local testing. API requests are rate limited; configure `RATELIMIT_STORAGE_URI` to a shared Redis URL for multi-worker production deployments (the default in-memory store is intended for local/single-process use). The backend returns metadata and format-specific download routes for its yt-dlp fallback.

For GitHub Pages, set `customBackendUrl` near the top of `youtube-handler.js` to the deployed backend origin to enable fallback. GitHub Pages cannot run the Python backend; deploy it with the included `Procfile` and ensure CORS allows the Pages origin.

## GitHub Pages

Publish the repository root as the GitHub Pages source. No build step or external hosting setup is required.
