import logging
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import yt_dlp
from flask import Flask, jsonify, request, send_file, send_from_directory
from werkzeug.utils import secure_filename


ROOT = Path(__file__).resolve().parent
ALLOWED_PAGES = {
    "ai-chat.html",
    "index.html",
    "tiktok-downloader.html",
    "youtube-downloader.html",
}
YOUTUBE_HOSTS = {
    "youtu.be",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
}
app = Flask(__name__, static_folder=None)
logging.basicConfig(level=logging.INFO)


def validate_youtube_url(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 2048:
        raise ValueError("Enter a valid YouTube video URL.")

    try:
        parsed = urlsplit(value.strip())
        hostname = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Enter a valid YouTube video URL.") from exc

    if (
        parsed.scheme not in {"http", "https"}
        or hostname not in YOUTUBE_HOSTS
        or parsed.username is not None
        or parsed.password is not None
        or port not in {None, 80, 443}
        or not parsed.path
    ):
        raise ValueError("Use a supported YouTube video URL.")

    return value.strip()


def ydl_options(**overrides):
    return {
        "cachedir": False,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 15,
        "retries": 1,
        **overrides,
    }


@app.get("/")
def home():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:page>")
def site_page(page):
    if page not in ALLOWED_PAGES:
        return jsonify(error="Page not found."), 404
    return send_from_directory(ROOT, page)


@app.post("/api/extract")
def extract_video():
    payload = request.get_json(silent=True)
    try:
        video_url = validate_youtube_url(payload.get("url") if isinstance(payload, dict) else None)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400

    try:
        with yt_dlp.YoutubeDL(ydl_options()) as ydl:
            info = ydl.extract_info(video_url, download=False)
    except yt_dlp.utils.DownloadError:
        app.logger.info("yt-dlp could not extract a submitted video URL")
        return jsonify(error="Could not retrieve this video. Check the URL and try again."), 422

    if not info or info.get("_type") == "playlist":
        return jsonify(error="The link must point to a single YouTube video."), 422

    download_url = "/api/download?" + urlencode({"url": video_url})
    return jsonify(
        title=info.get("title") or "YouTube video",
        download_url=download_url,
    )


@app.get("/api/download")
def download_video():
    try:
        video_url = validate_youtube_url(request.args.get("url"))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400

    temp_dir = tempfile.mkdtemp(prefix="mediaflow-")
    try:
        with yt_dlp.YoutubeDL(
            ydl_options(
                format="best[ext=mp4]/best",
                outtmpl=str(Path(temp_dir) / "%(id)s.%(ext)s"),
            )
        ) as ydl:
            info = ydl.extract_info(video_url, download=True)
        files = [path for path in Path(temp_dir).iterdir() if path.is_file()]
        if len(files) != 1:
            shutil.rmtree(temp_dir, ignore_errors=True)
            return jsonify(error="The video download could not be prepared."), 502

        media_file = files[0]
        safe_title = secure_filename((info or {}).get("title") or "video") or "video"
        suffix = media_file.suffix if re.fullmatch(r"\.[a-zA-Z0-9]{1,8}", media_file.suffix) else ".mp4"
        response = send_file(
            media_file,
            as_attachment=True,
            download_name=f"{safe_title}{suffix}",
        )
        response.direct_passthrough = False
        response.call_on_close(lambda: shutil.rmtree(temp_dir, ignore_errors=True))
        return response
    except yt_dlp.utils.DownloadError:
        shutil.rmtree(temp_dir, ignore_errors=True)
        app.logger.info("yt-dlp could not download a submitted video URL")
        return jsonify(error="Could not download this video. It may be unavailable or unsupported."), 422
    except OSError:
        shutil.rmtree(temp_dir, ignore_errors=True)
        app.logger.exception("Unable to prepare a video download")
        return jsonify(error="The video download could not be prepared. Please try again."), 500


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
