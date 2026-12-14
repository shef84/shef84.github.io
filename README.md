# Shef84.github.io

MediaFlow is a tools site. Most pages run in the browser; the YouTube downloader uses a small Flask backend powered only by yt-dlp.

## TikTok downloader

`tiktok-downloader.html` sends the submitted TikTok URL directly to TikWM's public API from the browser. The request uses `https://tikwm.com/api/?url=...&hd=1`, with `https://www.tikwm.com/api/` as a fallback. No API key is configured or required. TikWM is a third-party service, so availability, rate limits, and browser CORS access may vary.

The page displays the metadata and media links returned by TikWM; it does not remove existing watermarks or attribution. Only save content you own or are authorized to download, and follow TikTok's terms.

## AI chat

`ai-chat.html` calls Pollinations' Classic text endpoint (`https://text.pollinations.ai/openai`) directly from the browser. It requires no API key or backend. This is separate from the newer `gen.pollinations.ai` API, which may require an API key. Classic is a community service and remains subject to provider availability and usage limits.

## YouTube downloader

`youtube-downloader.html` sends YouTube URLs to the local Flask service in `app.py`. The service validates that URLs use a YouTube host, extracts the video title, and provides a backend download link using yt-dlp. It has no third-party API integrations or API keys. Only download content you own or are authorized to save, and follow YouTube's terms.

Run the site and API locally with Python 3.10 or later:

```sh
python -m pip install -r requirements.txt
python app.py
```

Then open `http://127.0.0.1:5000/youtube-downloader.html`. GitHub Pages can serve the static pages, but does not run the Python backend. For public use, serve this page from the Python host or configure a same-origin `/api` proxy to the backend.

## GitHub Pages

Publish the repository root as the GitHub Pages source. No build step or external hosting setup is required.
