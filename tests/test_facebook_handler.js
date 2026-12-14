const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "facebook-handler.js"), "utf8");
const window = { setTimeout, clearTimeout };
const context = {
  URL,
  document: {
    querySelector: () => null,
    querySelectorAll: () => []
  },
  window
};
vm.runInNewContext(source, context);
const { parseFacebookUrl } = window.MediaFlowFacebook;

test("accepts Facebook watch, reel, share, mobile, and fb.watch video links", () => {
  const cases = [
    ["https://www.facebook.com/watch/?v=123&si=tracking", "https://www.facebook.com/watch/?v=123"],
    ["https://m.facebook.com/video.php?v=456&ref=share", "https://www.facebook.com/video.php?v=456"],
    ["https://www.facebook.com/reel/789?mibextid=tracking", "https://www.facebook.com/reel/789"],
    ["https://facebook.com/share/v/opaque-token?mibextid=tracking", "https://www.facebook.com/share/v/opaque-token"],
    ["https://fb.watch/short-code/?si=tracking", "https://fb.watch/short-code"]
  ];

  for (const [url, cleanUrl] of cases) {
    assert.equal(parseFacebookUrl(url).cleanUrl, cleanUrl);
  }
});

test("rejects lookalike domains, non-video pages, and unsafe schemes", () => {
  for (const url of [
    "https://facebook.com.example.org/watch/?v=123",
    "https://facebook.com/profile.php?id=123",
    "javascript://facebook.com/reel/123",
    "https://facebook.com:8443/watch/?v=123"
  ]) {
    assert.equal(parseFacebookUrl(url), null);
  }
});
