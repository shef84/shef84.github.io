# Shef84.github.io

MediaFlow is a static media-tools site. The TikTok page uses a Cloudflare Worker and a self-hosted, open-source yt-dlp parser; no paid API or API key is required.

## AI chat

`ai-chat.html` calls Pollinations' Classic text endpoint (`https://text.pollinations.ai/openai`) directly from the browser. It requires no API key, backend, GitHub Models, or Cloudflare AI binding. This is separate from the newer `gen.pollinations.ai` API, whose current documentation requires an API key. Classic is a community service and remains subject to provider availability and abuse limits.

## TikTok downloader setup

1. Deploy `Dockerfile` to a container host such as Render or Hugging Face Spaces. The container runs FastAPI on the host's `PORT` (7860 by default) and installs FFmpeg for MP3 conversion.
2. Set the Worker environment variable `BACKEND_URL` to the parser's base HTTPS URL, for example `https://your-parser-host.example`. Do not add `/api/extract`; the Worker appends that path.
3. Set `WORKER_URL` in `tiktok-downloader.html` to the deployed Worker URL ending in `/api/media`. This is a public endpoint URL, not a key.
4. Deploy the site to GitHub Pages and the Worker to Cloudflare.

The Worker accepts `POST {"url":"https://www.tiktok.com/..."}` at `/api/media`, handles `OPTIONS` preflights, and returns:

```json
{
  "title": "Video title",
  "cover": "https://...",
  "hd_video": "https://...",
  "audio": "https://.../api/audio?url=..."
}
```

The parser returns the best directly available video format and generates an MP3 through its `/api/audio` route. It does not remove existing watermarks or attribution. Only download content you own or are authorized to save, and follow TikTok's terms. Free hosting plans may sleep, impose limits, or change availability; yt-dlp support can also vary as TikTok changes.
