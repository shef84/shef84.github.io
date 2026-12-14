"""Flask REST API for yt-dlp metadata extraction."""

from flask import Flask, jsonify, request
from flask_cors import CORS

from ytdlp_wrapper import YtDlpError, get_video_info


app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": "*"}}, send_wildcard=True)


def _error_response(code, message, status):
    return jsonify({"error": {"code": code, "message": message}}), status


@app.route("/api/info", methods=["GET", "POST", "OPTIONS"])
def video_info():
    if request.method == "OPTIONS":
        return "", 204

    if request.method == "GET":
        url = request.args.get("url", "")
    else:
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return _error_response("invalid_json", "Send a JSON object containing a url field.", 400)
        url = payload.get("url", "")

    try:
        return jsonify(get_video_info(url))
    except YtDlpError as exc:
        return _error_response(exc.code, str(exc), exc.status_code)


@app.get("/health")
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=False)
