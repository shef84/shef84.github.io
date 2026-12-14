// Replace this with a Cobalt API instance URL you are authorized to use.
// https://example.com is only a placeholder and will not process downloads.
const API_ENDPOINT = "https://example.com/";

const form = document.getElementById("download-form");
const input = document.getElementById("video-url");
const formatSelect = document.getElementById("download-format");
const submitButton = document.getElementById("submit-button");
const submitLabel = document.getElementById("submit-label");
const message = document.getElementById("message");
const result = document.getElementById("result");
const cover = document.getElementById("cover");
const title = document.getElementById("title");
const downloadLink = document.getElementById("download-link");

function setMessage(text, kind = "") {
  message.textContent = text;
  message.className = `message${kind ? ` ${kind}` : ""}`;
}

function setLoading(loading) {
  submitButton.disabled = loading;
  submitButton.classList.toggle("loading", loading);
  submitLabel.textContent = loading ? "Fetching…" : "Fetch Video";
}

function getYouTubeVideoId(value) {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    const validHost = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"].includes(host);
    if (!validHost || url.protocol !== "https:") return null;

    let id = "";
    if (host.endsWith("youtu.be")) {
      id = url.pathname.split("/").filter(Boolean)[0] || "";
    } else if (url.pathname === "/watch") {
      id = url.searchParams.get("v") || "";
    } else {
      id = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/)?.[1] || "";
    }

    return /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function safeMediaUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function safeFilename(value, fallback) {
  return (value || fallback)
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100) || fallback;
}

function getApiUrl() {
  let url;
  try {
    url = new URL(API_ENDPOINT);
  } catch {
    throw new Error("The Cobalt API endpoint is not a valid URL. Update API_ENDPOINT in youtube-downloader.js.");
  }

  if (url.hostname === "example.com") {
    throw new Error("Configure API_ENDPOINT in youtube-downloader.js with a Cobalt instance you are authorized to use.");
  }
  if (url.protocol !== "https:") {
    throw new Error("Use an HTTPS Cobalt API endpoint.");
  }
  return url.href;
}

function getCobaltError(payload) {
  const code = String(payload?.error?.code || "").toLowerCase();
  if (code.includes("rate") || code.includes("limit")) {
    return "This Cobalt instance is rate-limited. Please try again later or configure another authorized instance.";
  }
  if (code.includes("auth") || code.includes("token") || code.includes("turnstile")) {
    return "This Cobalt instance requires authorization. Configure an instance you are permitted to use.";
  }
  return "Cobalt could not process this YouTube URL. Check that the video is public and try again.";
}

async function requestCobalt(youtubeUrl, format) {
  const apiUrl = getApiUrl();
  const isAudio = format === "audio";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);

  let response;
  try {
    response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        url: youtubeUrl,
        videoQuality: isAudio ? "1080" : format,
        downloadMode: isAudio ? "audio" : "auto",
        ...(isAudio ? { audioFormat: "mp3" } : { youtubeVideoContainer: "mp4" })
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Cobalt took too long to respond. Please try again.");
    }
    throw new Error("Could not reach the Cobalt instance. It may be offline, blocked by CORS, or unavailable.");
  } finally {
    clearTimeout(timeout);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The Cobalt instance returned an unreadable response. Check that API_ENDPOINT points to its API route.");
  }

  if (response.status === 429) {
    throw new Error("This Cobalt instance is rate-limited. Please try again later or configure another authorized instance.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("This Cobalt instance requires authorization or does not allow this request.");
  }
  if (response.status >= 500) {
    throw new Error("The Cobalt instance is temporarily offline. Please try again later.");
  }
  if (!response.ok) {
    throw new Error(`Cobalt returned HTTP ${response.status}. Check the configured API endpoint.`);
  }
  if (payload?.status === "error") throw new Error(getCobaltError(payload));

  if (!["tunnel", "redirect"].includes(payload?.status)) {
    throw new Error("Cobalt returned a response that this page cannot download directly. Try another format or instance.");
  }

  const url = safeMediaUrl(payload.url);
  if (!url) throw new Error("Cobalt did not return a valid direct download link.");
  return { url, filename: payload.filename, metadata: payload.output?.metadata };
}

function showResult(videoId, file, format) {
  const isAudio = format === "audio";
  const extension = isAudio ? "mp3" : "mp4";
  const suggestedName = file.filename || file.metadata?.title || `youtube-video-${videoId}`;
  const filename = safeFilename(suggestedName, `youtube-video-${videoId}`)
    .replace(/\.(mp4|mp3|webm|mkv)$/i, "");

  title.textContent = file.metadata?.title || filename || "YouTube video";
  cover.hidden = false;
  cover.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  cover.onerror = () => {
    cover.hidden = true;
    cover.removeAttribute("src");
  };

  downloadLink.href = file.url;
  downloadLink.download = `${filename}.${extension}`;
  downloadLink.textContent = `Download ${isAudio ? "MP3 Audio" : `${format}p MP4`}`;
  downloadLink.hidden = false;
  result.classList.add("visible");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  result.classList.remove("visible");
  downloadLink.hidden = true;

  const youtubeUrl = input.value.trim();
  const videoId = getYouTubeVideoId(youtubeUrl);
  if (!videoId) {
    setMessage("Enter a valid HTTPS YouTube link from youtube.com or youtu.be.", "error");
    input.focus();
    return;
  }

  setLoading(true);
  setMessage("Contacting Cobalt…");
  try {
    const file = await requestCobalt(youtubeUrl, formatSelect.value);
    showResult(videoId, file, formatSelect.value);
    setMessage("The download link is ready.", "success");
  } catch (error) {
    setMessage(error.message || "Could not retrieve this YouTube video.", "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("paste-button").addEventListener("click", async () => {
  try {
    input.value = await navigator.clipboard.readText();
    input.focus();
    setMessage("Link pasted from clipboard.");
  } catch {
    setMessage("Clipboard access was denied. Paste the link into the field manually.", "error");
    input.focus();
  }
});

document.getElementById("clear-button").addEventListener("click", () => {
  input.value = "";
  result.classList.remove("visible");
  downloadLink.hidden = true;
  setMessage("");
  input.focus();
});
