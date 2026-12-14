"""Safe metadata extraction helpers shared by the Flask and Tornado APIs."""

import ipaddress
import socket
from urllib.parse import urlsplit

import yt_dlp


class YtDlpError(Exception):
    """Base error for a failed metadata extraction."""

    code = "extraction_error"
    status_code = 502


class UnsupportedUrlError(YtDlpError):
    code = "unsupported_url"
    status_code = 400


class VideoUnavailableError(YtDlpError):
    code = "video_unavailable"
    status_code = 404


class NetworkError(YtDlpError):
    code = "network_error"
    status_code = 502


class ExtractionError(YtDlpError):
    code = "extraction_error"
    status_code = 502


_PRIVATE_HOST_SUFFIXES = (".localhost", ".local", ".internal", ".test")
_NETWORK_ERROR_MARKERS = (
    "timed out",
    "timeout",
    "connection",
    "connection refused",
    "connection reset",
    "network",
    "network is unreachable",
    "unable to download webpage",
    "unable to download api page",
    "http error",
    "name resolution",
    "name or service not known",
    "temporary failure",
    "dns",
)
_UNAVAILABLE_MARKERS = (
    "private video",
    "video unavailable",
    "video is unavailable",
    "has been removed",
    "not available",
    "does not exist",
    "account has been terminated",
)
_UNSUPPORTED_MARKERS = (
    "unsupported url",
    "unsupported url scheme",
    "no suitable extractor",
    "not a valid url",
)


def _validate_url(url):
    if not isinstance(url, str) or not url.strip():
        raise UnsupportedUrlError("Provide a video URL.")
    if len(url) > 2048:
        raise UnsupportedUrlError("The URL is too long.")

    try:
        parsed = urlsplit(url.strip())
        host = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise UnsupportedUrlError("The URL is invalid.") from exc

    if parsed.scheme not in {"http", "https"} or not host:
        raise UnsupportedUrlError("Only public HTTP or HTTPS video URLs are supported.")
    if parsed.username or parsed.password:
        raise UnsupportedUrlError("URLs containing embedded credentials are not supported.")

    host = host.rstrip(".").lower()
    if not host or host == "localhost" or host.endswith(_PRIVATE_HOST_SUFFIXES):
        raise UnsupportedUrlError("Private and local network URLs are not supported.")

    try:
        addresses = {ipaddress.ip_address(host)}
    except ValueError:
        try:
            addresses = {
                ipaddress.ip_address(result[4][0])
                for result in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
            }
        except (OSError, ValueError) as exc:
            raise NetworkError("The video host could not be resolved.") from exc

    if not addresses:
        raise NetworkError("The video host did not resolve to an address.")
    if any(not address.is_global for address in addresses):
        raise UnsupportedUrlError("Private and local network URLs are not supported.")

    return url.strip()


def _translate_ytdlp_error(error):
    message = str(error).lower()
    if any(marker in message for marker in _UNSUPPORTED_MARKERS):
        return UnsupportedUrlError("This URL is not supported by yt-dlp.")
    if any(marker in message for marker in _UNAVAILABLE_MARKERS):
        return VideoUnavailableError("The video is private, unavailable, or has been removed.")
    if any(marker in message for marker in _NETWORK_ERROR_MARKERS):
        return NetworkError("A network error prevented yt-dlp from reading this video.")
    return ExtractionError("yt-dlp could not extract metadata for this URL.")


def _format_metadata(item):
    media_url = item.get("url")
    extension = item.get("ext")
    if not media_url or not extension:
        return None

    width = item.get("width")
    height = item.get("height")
    video_codec = item.get("vcodec")
    audio_codec = item.get("acodec")

    if width and height:
        resolution = f"{width}x{height}"
    elif height:
        resolution = f"{height}p"
    elif video_codec == "none" and audio_codec not in (None, "none"):
        resolution = "audio only"
    else:
        resolution = item.get("resolution") or "unknown"

    return {
        "resolution": resolution,
        "extension": extension,
        "filesize": item.get("filesize") or item.get("filesize_approx"),
        "url": media_url,
    }


def get_video_info(url):
    """Extract metadata and direct format URLs without downloading media."""
    clean_url = _validate_url(url)
    options = {
        "skip_download": True,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 20,
    }

    try:
        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(clean_url, download=False)
    except yt_dlp.utils.YoutubeDLError as exc:
        raise _translate_ytdlp_error(exc) from None
    except (OSError, socket.timeout) as exc:
        raise NetworkError("A network error prevented yt-dlp from reading this video.") from exc

    if not info or not isinstance(info, dict):
        raise VideoUnavailableError("No video information was returned.")

    source_formats = info.get("formats") or ([info] if info.get("url") else [])
    formats = []
    for item in source_formats:
        if not isinstance(item, dict):
            continue
        clean_format = _format_metadata(item)
        if clean_format:
            formats.append(clean_format)

    return {
        "title": info.get("title"),
        "thumbnail": info.get("thumbnail"),
        "duration": info.get("duration"),
        "uploader": info.get("uploader"),
        "formats": formats,
    }
