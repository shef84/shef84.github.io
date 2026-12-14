import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import app


class YouTubeApiTests(unittest.TestCase):
    def setUp(self):
        app.app.config.update(TESTING=True)
        self.client = app.app.test_client()

    def test_extract_rejects_non_youtube_urls(self):
        response = self.client.post(
            "/api/extract",
            json={"url": "https://youtube.com.example.org/watch?v=abc"},
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json["error"], "Use a supported YouTube video URL.")

    @patch("app.yt_dlp.YoutubeDL")
    def test_extract_returns_title_and_backend_download_link(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance
        instance.extract_info.return_value = {"title": "Sample video"}
        youtube_dl.return_value = instance

        response = self.client.post(
            "/api/extract",
            json={"url": "https://youtu.be/video-id"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["title"], "Sample video")
        self.assertEqual(
            response.json["download_url"],
            "/api/download?url=https%3A%2F%2Fyoutu.be%2Fvideo-id",
        )

    @patch("app.yt_dlp.YoutubeDL")
    def test_extract_errors_are_returned_as_json(self, youtube_dl):
        instance = MagicMock()
        instance.__enter__.return_value = instance
        instance.extract_info.side_effect = app.yt_dlp.utils.DownloadError("unavailable")
        youtube_dl.return_value = instance

        response = self.client.post(
            "/api/extract",
            json={"url": "https://youtu.be/video-id"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json["error"],
            "Could not retrieve this video. Check the URL and try again.",
        )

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
            query_string={"url": "https://youtu.be/video-id"},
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
            query_string={"url": "https://youtu.be/video-id"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("error", response.json)
