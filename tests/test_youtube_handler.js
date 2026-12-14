const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "youtube-handler.js"), "utf8");
const window = { setTimeout, clearTimeout };
const context = {
  URL,
  URLSearchParams,
  document: { querySelector: () => null },
  window
};
vm.runInNewContext(source, context);
const { parseYouTubeUrl } = window.MediaFlowYouTube;

test("parses supported YouTube URL forms and removes tracking parameters", () => {
  const urls = [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=tracking&t=42&list=playlist",
    "http://www.youtube.com:80/watch?v=dQw4w9WgXcQ&t=42",
    "youtube.com/watch?list=playlist&v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ?si=tracking&t=42",
    "https://m.youtube.com/shorts/dQw4w9WgXcQ?feature=share",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  ];

  for (const url of urls) {
    const parsed = parseYouTubeUrl(url);
    assert.equal(parsed.videoId, "dQw4w9WgXcQ");
    assert.equal(parsed.cleanUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  }
});

test("rejects lookalike domains, invalid IDs, and non-video links", () => {
  for (const url of [
    "https://youtube.com.example.org/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/playlist?list=dQw4w9WgXcQ",
    "https://youtu.be/too-short",
    "javascript://youtube.com/watch?v=dQw4w9WgXcQ"
  ]) {
    assert.equal(parseYouTubeUrl(url), null);
  }
});
