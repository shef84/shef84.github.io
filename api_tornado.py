"""Asynchronous Tornado REST API for yt-dlp metadata extraction."""

import json
from concurrent.futures import ThreadPoolExecutor

import tornado.ioloop
import tornado.web

from ytdlp_wrapper import YtDlpError, get_video_info


EXECUTOR = ThreadPoolExecutor(max_workers=4)


class BaseHandler(tornado.web.RequestHandler):
    def set_default_headers(self):
        self.set_header("Access-Control-Allow-Origin", "*")
        self.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.set_header("Access-Control-Allow-Headers", "Content-Type")
        self.set_header("Access-Control-Max-Age", "86400")

    def options(self):
        self.set_status(204)
        self.finish()

    def write_error_response(self, code, message, status):
        self.set_status(status)
        self.finish({"error": {"code": code, "message": message}})


class InfoHandler(BaseHandler):
    async def get(self):
        await self.extract(self.get_query_argument("url", default=""))

    async def post(self):
        try:
            payload = json.loads(self.request.body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.write_error_response("invalid_json", "Send a JSON object containing a url field.", 400)
            return

        if not isinstance(payload, dict):
            self.write_error_response("invalid_json", "Send a JSON object containing a url field.", 400)
            return
        await self.extract(payload.get("url", ""))

    async def extract(self, url):
        if not isinstance(url, str) or not url.strip():
            self.write_error_response("missing_url", "A video url is required.", 400)
            return

        try:
            info = await tornado.ioloop.IOLoop.current().run_in_executor(
                EXECUTOR,
                get_video_info,
                url,
            )
        except YtDlpError as exc:
            self.write_error_response(exc.code, str(exc), exc.status_code)
            return
        self.finish(info)


class HealthHandler(BaseHandler):
    def get(self):
        self.finish({"status": "ok"})


def make_app():
    return tornado.web.Application([
        (r"/api/info", InfoHandler),
        (r"/health", HealthHandler),
    ])


if __name__ == "__main__":
    application = make_app()
    application.listen(8888, address="0.0.0.0")
    print("Tornado API listening on http://0.0.0.0:8888")
    tornado.ioloop.IOLoop.current().start()
