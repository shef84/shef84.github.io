import shutil
import tempfile
from pathlib import Path
from urllib.parse import quote, urlsplit

import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from yt_dlp.utils import DownloadError


app = FastAPI(title="Keyless TikTok media parser")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class ExtractRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)


def validate_tiktok_url(value: str) -> str:
    url = value.strip()
    try:
        parsed = urlsplit(url)
        hostname = (parsed.hostname or "").lower().rstrip(".")
    except ValueError as error:
        raise HTTPException(status_code=400, detail="A valid HTTPS TikTok URL is required.") from error

    if (
        parsed.scheme != "https"
        or not (hostname == "tiktok.com" or hostname.endswith(".tiktok.com"))
        or parsed.username
        or parsed.password
    ):
        raise HTTPException(status_code=400, detail="A valid HTTPS TikTok URL is required.")

    return url


def extract_info(url: str) -> dict:
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 20,
        "format": "best[ext=mp4]/best",
    }

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)

    if not info or info.get("_type") == "playlist":
        raise HTTPException(status_code=422, detail="The URL did not resolve to a single video.")

    return info


def select_video_url(info: dict) -> str:
    formats = info.get("formats") or []
    progressive = [
        item for item in formats
        if item.get("url")
        and item.get("vcodec") not in (None, "none")
        and item.get("acodec") not in (None, "none")
    ]

    candidates = progressive or [
        item for item in formats
        if item.get("url") and item.get("vcodec") not in (None, "none")
    ]

    if candidates:
        best = max(
            candidates,
            key=lambda item: (item.get("height") or 0, item.get("tbr") or 0),
        )
        return best["url"]

    direct_url = info.get("url")
    if direct_url:
        return direct_url

    raise HTTPException(status_code=422, detail="No downloadable video format was found.")


@app.post("/api/extract")
def extract_media(body: ExtractRequest, request: Request) -> dict[str, str]:
    video_url = validate_tiktok_url(body.url)

    try:
        info = extract_info(video_url)
    except DownloadError as error:
        raise HTTPException(status_code=422, detail="The video could not be extracted.") from error

    title = info.get("title") or "TikTok video"
    cover = info.get("thumbnail")
    if not cover:
        thumbnails = info.get("thumbnails") or []
        cover = next((item.get("url") for item in reversed(thumbnails) if item.get("url")), None)

    if not cover:
        raise HTTPException(status_code=422, detail="No video thumbnail was found.")

    video_link = select_video_url(info)
    base_url = str(request.base_url).rstrip("/")
    audio_link = f"{base_url}/api/audio?url={quote(video_url, safe='')}"

    return {
        "title": title,
        "cover": cover,
        "hd_video": video_link,
        "audio": audio_link,
    }


@app.get("/api/audio")
def get_audio(url: str = Query(min_length=1, max_length=2048)) -> FileResponse:
    video_url = validate_tiktok_url(url)
    temp_dir = tempfile.mkdtemp(prefix="tiktok-audio-")
    output = Path(temp_dir) / "audio.mp3"
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "format": "bestaudio/best",
        "outtmpl": str(Path(temp_dir) / "audio.%(ext)s"),
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "192",
            }
        ],
    }

    try:
        with yt_dlp.YoutubeDL(options) as downloader:
            downloader.download([video_url])
    except DownloadError as error:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise HTTPException(status_code=422, detail="Audio could not be extracted.") from error

    if not output.is_file():
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise HTTPException(status_code=502, detail="Audio conversion did not produce an MP3 file.")

    return FileResponse(
        output,
        media_type="audio/mpeg",
        filename="tiktok-audio.mp3",
        background=BackgroundTask(shutil.rmtree, temp_dir, ignore_errors=True),
    )
