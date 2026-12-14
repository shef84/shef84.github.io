import logging
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import yt_dlp
from flask import Flask, jsonify, request, send_file, send_from_directory
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.exceptions import HTTPException
from werkzeug.utils import secure_filename


ROOT = Path(__file__).resolve().parent
ALLOWED_PAGES = {
    "ai-chat.html",
    "facebook-downloader.html",
    "facebook-handler.js",
    "index.html",
    "tiktok-downloader.html",
    "youtube-downloader.html",
    "youtube-handler.js",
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
VIDEO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{11}$")
LOCAL_ORIGIN_PATTERN = re.compile(r"^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$")
DEFAULT_CORS_ORIGINS = (
    "https://github.io",
    "https://shef84.github.io",
)

app = Flask(__name__, static_folder=None)
app.config["CORS_ORIGINS"] = [
    origin.strip().rstrip("/")
    for origin in os.environ.get("CORS_ORIGINS", ",".join(DEFAULT_CORS_ORIGINS)).split(",")
    if origin.strip()
]
app.config["RATELIMIT_STORAGE_URI"] = os.environ.get("RATELIMIT_STORAGE_URI", "memory://")
CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [*app.config["CORS_ORIGINS"], LOCAL_ORIGIN_PATTERN],
            "methods": ["GET", "POST", "OPTIONS"],
            "allow_headers": ["Content-Type"],
        }
    },
    supports_credentials=False,
)
limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=[],
    storage_uri=app.config["RATELIMIT_STORAGE_URI"],
    headers_enabled=True,
)
logging.basicConfig(level=logging.INFO)


def api_success(data):
    return jsonify(ok=True, data=data)


def api_error(code, message, status):
    return jsonify(ok=False, error={"code": code, "message": message}), status


def validate_youtube_url(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 2048:
        raise ValueError("Enter a valid YouTube video URL.")

    try:
        url = value.strip()
        parsed = urlsplit(url)
        hostname = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Enter a valid YouTube video URL.") from exc

    valid_port = port is None or port == (443 if parsed.scheme == "https" else 80)
    if (
        parsed.scheme not in {"http", "https"}
        or hostname not in YOUTUBE_HOSTS
        or parsed.username is not None
        or parsed.password is not None
        or not valid_port
    ):
        raise ValueError("Use a supported YouTube video URL.")

    path_parts = [part for part in parsed.path.split("/") if part]
    if hostname == "youtu.be":
        video_id = path_parts[0] if len(path_parts) == 1 else None
    elif hostname in {"youtube-nocookie.com", "www.youtube-nocookie.com"}:
        video_id = path_parts[1] if len(path_parts) == 2 and path_parts[0] == "embed" else None
    elif path_parts == ["watch"]:
        video_ids = parse_qs(parsed.query).get("v", [])
        video_id = video_ids[0] if len(video_ids) == 1 else None
    elif len(path_parts) == 2 and path_parts[0] in {"shorts", "embed", "live"}:
        video_id = path_parts[1]
    else:
        video_id = None

    if not video_id or not VIDEO_ID_PATTERN.fullmatch(video_id):
        raise ValueError("Use a supported YouTube video URL.")

    return url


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


def downloadable_formats(info, video_url):
    formats = []
    for item in info.get("formats", []):
        format_id = item.get("format_id")
        extension = item.get("ext")
        if (
            not format_id
            or not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", str(format_id))
            or not isinstance(extension, str)
            or not re.fullmatch(r"[a-zA-Z0-9]{1,8}", extension)
        ):
            continue

        has_video = item.get("vcodec") not in {None, "none"}
        has_audio = item.get("acodec") not in {None, "none"}
        if has_video and has_audio:
            quality = item.get("resolution") or item.get("format_note") or (
                f"{item['height']}p" if item.get("height") else "Video"
            )
            group = "video"
        elif has_audio and not has_video:
            bitrate = item.get("abr")
            quality = f"{round(bitrate)} kbps" if isinstance(bitrate, (int, float)) else "Audio"
            group = "audio"
        else:
            continue

        formats.append(
            {
                "type": group,
                "quality": f"{quality} {extension.upper()}",
                "ext": extension.lower(),
                "url": "/api/download?" + urlencode(
                    {"url": video_url, "format_id": str(format_id)}
                ),
            }
        )

    video_formats = [item for item in formats if item["type"] == "video"]
    audio_formats = [item for item in formats if item["type"] == "audio"]
    return video_formats[:8] + audio_formats[:4]


def download_error_response(error):
    message = str(error).lower()
    if any(term in message for term in ("429", "rate limit", "too many requests")):
        return api_error(
            "upstream_rate_limited",
            "YouTube is processing requests slowly. Please try again later.",
            429,
        )
    if any(term in message for term in ("private video", "video is private")):
        return api_error(
            "video_private",
            "This video is private and cannot be downloaded.",
            403,
        )
    if any(term in message for term in ("video unavailable", "not available", "has been removed")):
        return api_error(
            "video_unavailable",
            "This video is unavailable. Check the link or try another video.",
            404,
        )
    return api_error(
        "video_unavailable",
        "This video could not be retrieved. It may be unavailable or unsupported.",
        422,
    )


@app.errorhandler(HTTPException)
def handle_http_exception(error):
    if not request.path.startswith("/api/"):
        return error

    status = error.code or 500
    if status == 429:
        response, status = api_error(
            "rate_limit_exceeded",
            "Too many requests. Please wait a moment and try again.",
            429,
        )
        retry_after = error.get_response().headers.get("Retry-After")
        if retry_after:
            response.headers["Retry-After"] = retry_after
        return response, status

    code = "method_not_allowed" if status == 405 else "not_found"
    message = "This API method is not supported." if status == 405 else "API endpoint not found."
    return api_error(code, message, status)


@app.errorhandler(Exception)
def handle_unexpected_error(error):
    if not request.path.startswith("/api/"):
        raise error
    app.logger.exception("Unhandled API error")
    return api_error("internal_error", "The service encountered an error. Please try again.", 500)


@app.get("/")
def home():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:page>")
def site_page(page):
    if page not in ALLOWED_PAGES:
        return jsonify(error="Page not found."), 404
    return send_from_directory(ROOT, page)


@app.post("/api/extract")
@limiter.limit("10 per minute")
def extract_video():
    payload = request.get_json(silent=True)
    try:
        video_url = validate_youtube_url(payload.get("url") if isinstance(payload, dict) else None)
    except ValueError as exc:
        return api_error("invalid_youtube_url", str(exc), 400)

    try:
        with yt_dlp.YoutubeDL(ydl_options()) as ydl:
            info = ydl.extract_info(video_url, download=False)
    except yt_dlp.utils.DownloadError as exc:
        app.logger.info("yt-dlp could not extract a submitted video URL")
        return download_error_response(exc)

    if not info or info.get("_type") == "playlist":
        return api_error(
            "invalid_youtube_url",
            "The link must point to a single YouTube video.",
            422,
        )

    download_url = "/api/download?" + urlencode({"url": video_url})
    return api_success(
        {
            "title": info.get("title") or "YouTube video",
            "thumbnail": info.get("thumbnail"),
            "duration": info.get("duration"),
            "formats": downloadable_formats(info, video_url),
            "download_url": download_url,
        }
    )


@app.get("/api/download")
@limiter.limit("5 per hour")
def download_video():
    try:
        video_url = validate_youtube_url(request.args.get("url"))
    except ValueError as exc:
        return api_error("invalid_youtube_url", str(exc), 400)

    requested_format = request.args.get("format_id")
    if requested_format and not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", requested_format):
        return api_error("invalid_format", "Choose one of the listed download formats.", 400)

    temp_dir = tempfile.mkdtemp(prefix="mediaflow-")
    cleanup_temp_dir = True
    try:
        format_selector = "best[ext=mp4]/best"
        if requested_format:
            with yt_dlp.YoutubeDL(ydl_options()) as ydl:
                available_info = ydl.extract_info(video_url, download=False)
            valid_format_ids = {
                str(item.get("format_id"))
                for item in (available_info or {}).get("formats", [])
                if item.get("format_id") is not None
            }
            if requested_format not in valid_format_ids:
                return api_error("invalid_format", "That download format is no longer available.", 400)
            format_selector = requested_format

        with yt_dlp.YoutubeDL(
            ydl_options(
                format=format_selector,
                outtmpl=str(Path(temp_dir) / "%(id)s.%(ext)s"),
            )
        ) as ydl:
            info = ydl.extract_info(video_url, download=True)
        files = [path for path in Path(temp_dir).iterdir() if path.is_file()]
        if len(files) != 1:
            return api_error(
                "download_failed",
                "The video download could not be prepared. Please try again.",
                502,
            )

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
        cleanup_temp_dir = False
        return response
    except yt_dlp.utils.DownloadError as exc:
        app.logger.info("yt-dlp could not download a submitted video URL")
        return download_error_response(exc)
    except OSError:
        app.logger.exception("Unable to prepare a video download")
        return api_error(
            "download_failed",
            "The video download could not be prepared. Please try again.",
            500,
        )
    finally:
        if cleanup_temp_dir:
            shutil.rmtree(temp_dir, ignore_errors=True)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=False)
