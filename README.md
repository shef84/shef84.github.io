# Shef84.github.io

MediaFlow is a static tools site for GitHub Pages. Site features run in the browser; this repository does not require a backend server, Cloudflare Worker, Docker container, or API key.

## TikTok downloader

`tiktok-downloader.html` sends the submitted TikTok URL directly to TikWM's public API from the browser. The request uses `https://tikwm.com/api/?url=...&hd=1`, with `https://www.tikwm.com/api/` as a fallback. No API key is configured or required. TikWM is a third-party service, so availability, rate limits, and browser CORS access may vary.

The page displays the metadata and media links returned by TikWM; it does not remove existing watermarks or attribution. Only save content you own or are authorized to download, and follow TikTok's terms.

## AI chat

`ai-chat.html` calls Pollinations' Classic text endpoint (`https://text.pollinations.ai/openai`) directly from the browser. It requires no API key or backend. This is separate from the newer `gen.pollinations.ai` API, which may require an API key. Classic is a community service and remains subject to provider availability and usage limits.

## YouTube downloader

`youtube-downloader.html` is a static "Coming Soon" page. No YouTube download service or backend is configured.

## GitHub Pages

Publish the repository root as the GitHub Pages source. No build step or external hosting setup is required.
