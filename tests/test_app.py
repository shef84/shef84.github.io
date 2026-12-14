import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import app


class YouTubeApiTests(unittest.TestCase):
    def setUp(self):
        app.app.config.update(TESTING=True)
        self.client = app.app.test_client()

    def test_extract_rejects_non_youtube_urls(self):
        for url in (
            "https://youtube.com.example.org/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/",
            "https://youtu.be/short",
        ):
            with self.subTest(url=url):
                response = self.client.post("/api/extract", json={"url": url})
                self.assertEqual(response.status_code, 400)
                self.assertFalse(response.json["ok"])
                self.assertEqual(response.json["error"]["code"], "invalid_youtube_url")

    @patch("app.yt_dlp.YoutubeDL")
    def test_extract_returns_title_and_backend_download_link(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance
        instance.extract_info.return_value = {"title": "Sample video"}
        youtube_dl.return_value = instance

        response = self.client.post(
            "/api/extract",
            json={"url": "https://youtu.be/dQw4w9WgXcQ"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json["ok"])
        self.assertEqual(response.json["data"]["title"], "Sample video")
        self.assertEqual(
            response.json["data"]["download_url"],
            "/api/download?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ",
        )

    @patch("app.yt_dlp.YoutubeDL")
    def test_extract_errors_have_user_friendly_status_and_messages(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance
        youtube_dl.return_value = instance

        cases = (
            ("Private video", 403, "video_private"),
            ("Video unavailable", 404, "video_unavailable"),
            ("HTTP Error 429: Too Many Requests", 429, "upstream_rate_limited"),
        )
        for detail, status, code in cases:
            with self.subTest(detail=detail):
                instance.extract_info.side_effect = app.yt_dlp.utils.DownloadError(detail)
                response = self.client.post(
                    "/api/extract",
                    json={"url": "https://youtu.be/dQw4w9WgXcQ"},
                )
                self.assertEqual(response.status_code, status)
                self.assertFalse(response.json["ok"])
                self.assertEqual(response.json["error"]["code"], code)
                self.assertTrue(response.json["error"]["message"])

    def test_cors_allows_configured_frontends_and_localhost_only(self):
        for origin in ("https://github.io", "https://shef84.github.io"):
            with self.subTest(origin=origin):
                allowed = self.client.options(
                    "/api/extract",
                    headers={
                        "Origin": origin,
                        "Access-Control-Request-Method": "POST",
                        "Access-Control-Request-Headers": "content-type",
                    },
                )
                self.assertEqual(allowed.headers["Access-Control-Allow-Origin"], origin)

        localhost = self.client.options(
            "/api/extract",
            headers={
                "Origin": "http://localhost:5500",
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertEqual(localhost.headers["Access-Control-Allow-Origin"], "http://localhost:5500")

        denied = self.client.options(
            "/api/extract",
            headers={
                "Origin": "https://attacker.example",
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertNotIn("Access-Control-Allow-Origin", denied.headers)

    def test_extract_is_rate_limited_with_json_error(self):
        environ_base = {"REMOTE_ADDR": "198.51.100.42"}
        for _ in range(10):
            response = self.client.post(
                "/api/extract",
                json={"url": "not a YouTube URL"},
                environ_base=environ_base,
            )
            self.assertEqual(response.status_code, 400)

        response = self.client.post(
            "/api/extract",
            json={"url": "not a YouTube URL"},
            environ_base=environ_base,
        )
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json["error"]["code"], "rate_limit_exceeded")

    @patch("app.yt_dlp.YoutubeDL")
    def test_download_streams_file_and_cleans_temporary_directory(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance

        def extract_info(_url, download=False):
            output_template = youtube_dl.call_args.args[0]["outtmpl"]
            media_path = Path(output_template.replace("%(id)s.%(ext)s", "video.mp4"))
            media_path.write_bytes(b"video bytes")
            return {"title": "Sample video"}

        instance.extract_info.side_effect = extract_info
        youtube_dl.return_value = instance

        response = self.client.get(
            "/api/download",
            query_string={"url": "https://youtu.be/dQw4w9WgXcQ"},
            buffered=False,
        )
        output_template = youtube_dl.call_args.args[0]["outtmpl"]
        temp_dir = Path(output_template).parent

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, b"video bytes")
        self.assertIn("Sample_video.mp4", response.headers["Content-Disposition"])
        response.close()
        self.assertFalse(temp_dir.exists())

    @patch("app.yt_dlp.YoutubeDL")
    def test_download_errors_are_returned_as_json(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance
        instance.extract_info.side_effect = app.yt_dlp.utils.DownloadError("unavailable")
        youtube_dl.return_value = instance

        response = self.client.get(
            "/api/download",
            query_string={"url": "https://youtu.be/dQw4w9WgXcQ"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertFalse(response.json["ok"])
        self.assertIn("error", response.json)
