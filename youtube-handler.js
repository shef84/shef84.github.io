(() => {
  const CONFIG = Object.freeze({
    pipedApiBaseUrl: "https://pipedapi.adminforge.de",
    customBackendUrl: "",
    requestTimeoutMs: 15000
  });

  const YOUTUBE_HOSTS = new Set([
    "youtu.be",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com"
  ]);
  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const form = document.querySelector("#download-form");
  const input = document.querySelector("#video-url");
  const submitButton = document.querySelector("#submit-button");
  const message = document.querySelector("#message");
  const loading = document.querySelector("#loading");
  const result = document.querySelector("#result");
  const thumbnail = document.querySelector("#video-thumbnail");
  const videoTitle = document.querySelector("#video-title");
  const videoDuration = document.querySelector("#video-duration");
  const videoFormats = document.querySelector("#video-formats");
  const audioFormats = document.querySelector("#audio-formats");

  function parseYouTubeUrl(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 2048) {
      return null;
    }

    let url;
    try {
      const inputUrl = value.trim();
      url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(inputUrl) ? inputUrl : `https://${inputUrl}`);
    } catch {
      return null;
    }

    const host = url.hostname.toLowerCase();
    if (
      !YOUTUBE_HOSTS.has(host) ||
      url.username ||
      url.password ||
      (url.port && url.port !== (url.protocol === "https:" ? "443" : "80")) ||
      (url.protocol !== "https:" && url.protocol !== "http:")
    ) {
      return null;
    }

    const path = url.pathname.split("/").filter(Boolean);
    let videoId = null;
    if (host === "youtu.be") {
      videoId = path.length === 1 ? path[0] : null;
    } else if (host === "youtube-nocookie.com" || host === "www.youtube-nocookie.com") {
      videoId = path.length === 2 && path[0] === "embed" ? path[1] : null;
    } else if (path.length === 1 && path[0] === "watch") {
      const ids = url.searchParams.getAll("v");
      videoId = ids.length === 1 ? ids[0] : null;
    } else if (path.length === 2 && ["shorts", "embed", "live", "v"].includes(path[0])) {
      videoId = path[1];
    }

    if (!videoId || !VIDEO_ID_PATTERN.test(videoId)) {
      return null;
    }

    return {
      videoId,
      cleanUrl: `https://www.youtube.com/watch?v=${videoId}`
    };
  }

  function apiErrorMessage(status, reason) {
    const readableReason = reason || "The service did not provide an error description.";
    return `Request failed (HTTP ${status}): ${readableReason}`;
  }

  function cleanResponseText(text) {
    return text
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
  }

  async function readJsonResponse(response) {
    const text = await response.text();
    const contentType = response.headers.get("Content-Type") || "";
    const isJson = /(?:application|text)\/(?:[\w.+-]*\+)?json\b/i.test(contentType);
    let payload;

    if (isJson && text) {
      try {
        payload = JSON.parse(text);
      } catch {
        if (response.ok) {
          throw new Error(apiErrorMessage(response.status, "The service returned invalid JSON."));
        }
      }
    }

    if (!response.ok) {
      const errorField = payload?.error;
      const reason = (typeof errorField === "string" ? errorField : errorField?.message)
        || payload?.message
        || cleanResponseText(text)
        || response.statusText;
      throw new Error(apiErrorMessage(response.status, String(reason)));
    }

    if (!isJson || !payload || typeof payload !== "object") {
      throw new Error(apiErrorMessage(response.status, "The service returned an unexpected response."));
    }
    return payload;
  }

  async function fetchJson(url, options = {}) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      return await readJsonResponse(response);
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error(`Request timed out after ${CONFIG.requestTimeoutMs / 1000} seconds.`);
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function safeMediaUrl(value) {
    if (typeof value !== "string") {
      return "";
    }
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function extensionFromFormat(value, mimeType = "") {
    const raw = String(value || "").toLowerCase();
    const mime = mimeType.toLowerCase();
    if (mime.includes("audio/mp4")) return "m4a";
    if (mime.includes("audio/mpeg")) return "mp3";
    if (raw.includes("mp4") || raw.includes("mpeg_4")) return "mp4";
    if (raw.includes("webm")) return "webm";
    if (raw.includes("m4a") || raw.includes("mp4a")) return "m4a";
    if (raw.includes("mp3") || raw.includes("mpeg")) return "mp3";
    if (mime.includes("video/mp4")) return "mp4";
    return "webm";
  }

  function normalizePipedResponse(payload) {
    if (payload?.error) {
      throw new Error(String(payload.error));
    }

    const formats = [];
    for (const stream of Array.isArray(payload.videoStreams) ? payload.videoStreams : []) {
      if (!stream || typeof stream !== "object") continue;
      const url = safeMediaUrl(stream.url);
      if (!url || stream.videoOnly) continue;
      const ext = extensionFromFormat(stream.format, stream.mimeType);
      formats.push({
        type: "video",
        quality: [stream.quality, ext.toUpperCase()].filter(Boolean).join(" "),
        ext,
        url
      });
    }
    for (const stream of Array.isArray(payload.audioStreams) ? payload.audioStreams : []) {
      if (!stream || typeof stream !== "object") continue;
      const url = safeMediaUrl(stream.url);
      if (!url) continue;
      const ext = extensionFromFormat(stream.format, stream.mimeType);
      formats.push({
        type: "audio",
        quality: [stream.quality, ext.toUpperCase()].filter(Boolean).join(" "),
        ext,
        url
      });
    }

    return {
      title: typeof payload.title === "string" && payload.title.trim() ? payload.title : "YouTube video",
      duration: Number.isFinite(Number(payload.duration)) ? Number(payload.duration) : null,
      thumbnail: safeMediaUrl(payload.thumbnailUrl || payload.thumbnail),
      formats
    };
  }

  async function fetchFromPiped(videoId) {
    const baseUrl = CONFIG.pipedApiBaseUrl.replace(/\/+$/, "");
    const payload = await fetchJson(`${baseUrl}/streams/${encodeURIComponent(videoId)}`);
    const video = normalizePipedResponse(payload);
    if (!video.formats.length) {
      throw new Error("The Piped API returned no downloadable formats.");
    }
    return video;
  }

  async function fetchFromCustomBackend(cleanUrl) {
    if (!CONFIG.customBackendUrl) {
      throw new Error("The custom yt-dlp backend is not configured.");
    }

    const baseUrl = CONFIG.customBackendUrl.replace(/\/+$/, "");
    const payload = await fetchJson(`${baseUrl}/api/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: cleanUrl })
    });
    if (payload.ok !== true || !payload.data || typeof payload.data.title !== "string") {
      throw new Error("The custom backend returned incomplete video details.");
    }

    const backendFormats = Array.isArray(payload.data.formats) ? payload.data.formats : [];
    return {
      title: payload.data.title,
      duration: Number.isFinite(Number(payload.data.duration)) ? Number(payload.data.duration) : null,
      thumbnail: safeMediaUrl(payload.data.thumbnail),
      formats: backendFormats
        .filter((format) => format && (format.type === "video" || format.type === "audio"))
        .map((format) => {
          if (typeof format.url !== "string" || !format.url.trim()) return null;
          let resolvedUrl = "";
          try {
            resolvedUrl = new URL(format.url, baseUrl).href;
          } catch {
            return null;
          }
          return {
            type: format.type,
            quality: String(format.quality || format.ext || format.type),
            ext: /^[a-zA-Z0-9]{1,8}$/.test(String(format.ext || ""))
              ? String(format.ext).toLowerCase()
              : "mp4",
            url: safeMediaUrl(resolvedUrl)
          };
        })
        .filter(Boolean)
        .filter((format) => format.url)
    };
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "Duration unavailable";
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remainder = total % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
      : `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  function safeFilename(title, extension) {
    const base = title
      .normalize("NFKD")
      .replace(/[^\w -]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 100) || "video";
    return `${base}.${extension}`;
  }

  function renderFormats(container, formats, title) {
    container.replaceChildren();
    const available = formats.filter((format) => format.type === container.dataset.formatType);
    container.closest(".format-group").hidden = available.length === 0;
    for (const format of available) {
      const link = document.createElement("a");
      link.className = "button format-button";
      link.href = format.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.download = safeFilename(title, format.ext);
      link.textContent = `Download ${format.quality}`;
      container.append(link);
    }
  }

  function renderVideo(video) {
    videoTitle.textContent = video.title;
    videoDuration.textContent = formatDuration(video.duration);
    if (video.thumbnail) {
      thumbnail.src = video.thumbnail;
      thumbnail.alt = `Thumbnail for ${video.title}`;
      thumbnail.hidden = false;
    } else {
      thumbnail.removeAttribute("src");
      thumbnail.alt = "";
      thumbnail.hidden = true;
    }
    renderFormats(videoFormats, video.formats, video.title);
    renderFormats(audioFormats, video.formats, video.title);
    result.hidden = false;
  }

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.dataset.error = String(isError);
  }

  function setLoading(isLoading) {
    loading.hidden = !isLoading;
    submitButton.disabled = isLoading;
    submitButton.textContent = isLoading ? "Looking up…" : "Get video";
  }

  function validateInput(value, showEmpty = false) {
    const parsed = parseYouTubeUrl(value);
    if (parsed) {
      showMessage("");
      return parsed;
    }
    if (value.trim() || showEmpty) {
      showMessage("Enter a valid YouTube video link.", true);
    } else {
      showMessage("");
    }
    return null;
  }

  window.MediaFlowYouTube = Object.freeze({ parseYouTubeUrl });

  if (!form) return;

  input.addEventListener("paste", (event) => {
    const pastedText = event.clipboardData?.getData("text") || "";
    window.setTimeout(() => validateInput(pastedText), 0);
  });

  input.addEventListener("input", () => {
    if (!input.value.trim()) {
      showMessage("");
      return;
    }
    const parsed = parseYouTubeUrl(input.value);
    if (parsed) showMessage("");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    result.hidden = true;
    const parsed = validateInput(input.value, true);
    if (!parsed) return;

    showMessage("");
    setLoading(true);
    try {
      let video;
      try {
        video = await fetchFromPiped(parsed.videoId);
      } catch (primaryError) {
        if (!CONFIG.customBackendUrl) throw primaryError;
        showMessage("Public API unavailable. Trying the configured yt-dlp backend…");
        try {
          video = await fetchFromCustomBackend(parsed.cleanUrl);
        } catch (fallbackError) {
          throw new Error(
            `Public API: ${primaryError.message} Custom backend: ${fallbackError.message}`
          );
        }
      }

      if (!video.formats.length) {
        throw new Error("The video was found, but no downloadable formats are available.");
      }
      renderVideo(video);
      showMessage("Video details are ready.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "The video could not be processed.", true);
    } finally {
      setLoading(false);
    }
  });
})();
