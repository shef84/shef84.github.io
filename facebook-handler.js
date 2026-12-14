(() => {
  const CONFIG = Object.freeze({
    cobaltApiBaseUrl: "https://api.cobalt.tools/",
    customBackendUrl: "",
    requestTimeoutMs: 20000
  });

  const FACEBOOK_HOSTS = new Set([
    "facebook.com",
    "www.facebook.com",
    "m.facebook.com",
    "mbasic.facebook.com",
    "web.facebook.com",
    "fb.watch",
    "www.fb.watch"
  ]);
  const form = document.querySelector("#download-form");
  const input = document.querySelector("#video-url");
  const submitButton = document.querySelector("#submit-button");
  const submitLabel = document.querySelector("#submit-label");
  const message = document.querySelector("#message");
  const result = document.querySelector("#result");
  const cover = document.querySelector("#cover");
  const coverPlaceholder = document.querySelector("#cover-placeholder");
  const title = document.querySelector("#video-title");
  const duration = document.querySelector("#video-duration");
  const formatLinks = [...document.querySelectorAll("[data-format]")];
  const FORMAT_OPTIONS = {
    hd1080: { label: "HD · 1080p", videoQuality: "1080", downloadMode: "video" },
    hd720: { label: "HD · 720p", videoQuality: "720", downloadMode: "video" },
    sd360: { label: "SD · 360p", videoQuality: "360", downloadMode: "video" },
    mp3: { label: "MP3 Audio", downloadMode: "audio", audioFormat: "mp3" },
    m4a: { label: "M4A Audio", downloadMode: "audio", audioFormat: "m4a" }
  };
  let currentVideoUrl = "";
  let currentTitle = "facebook-video";

  function parseFacebookUrl(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 4096) {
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
    const defaultPort = url.protocol === "https:" ? "443" : "80";
    if (
      !FACEBOOK_HOSTS.has(host) ||
      url.username ||
      url.password ||
      (url.port && url.port !== defaultPort) ||
      (url.protocol !== "https:" && url.protocol !== "http:")
    ) {
      return null;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    const hasVideoQuery = ["v", "video_id", "story_fbid"].some((key) => url.searchParams.getAll(key).length === 1);
    const isShortLink = (host === "fb.watch" || host === "www.fb.watch") && parts.length === 1;
    const isWatchLink = (parts[0] === "watch" || parts[0] === "video.php") && hasVideoQuery;
    const isReelLink = parts[0] === "reel" && parts.length === 2;
    const isShareLink = parts[0] === "share" && ["v", "r"].includes(parts[1]) && parts.length >= 3;
    const videoSegment = parts.indexOf("videos");
    const isVideosLink = videoSegment !== -1 && parts.length > videoSegment + 1;
    const isStoryLink = (parts[0] === "stories" && parts.length >= 3)
      || (["story.php", "permalink.php"].includes(parts[0]) && url.searchParams.getAll("story_fbid").length === 1);

    if (!(isShortLink || isWatchLink || isReelLink || isShareLink || isVideosLink || isStoryLink)) {
      return null;
    }

    if (isShortLink) {
      return { cleanUrl: `https://fb.watch/${parts[0]}` };
    }

    const canonicalPath = url.pathname.startsWith("/") ? url.pathname : `/${url.pathname}`;
    const canonical = new URL(`https://www.facebook.com${canonicalPath}`);
    if (isWatchLink) {
      for (const key of ["v", "video_id", "story_fbid"]) {
        const values = url.searchParams.getAll(key);
        if (values.length === 1) canonical.searchParams.set(key, values[0]);
      }
    }

    return { cleanUrl: canonical.href };
  }

  function cleanHtmlText(value) {
    return value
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

  function friendlyError(status, reason) {
    const detail = reason || "The service did not provide an error description.";
    if (status === 429) {
      return `The public downloader is rate-limited (HTTP 429). ${detail}`;
    }
    if (status === 403 && /private|permission|access/i.test(detail)) {
      return `This video is private or access-restricted (HTTP 403). ${detail}`;
    }
    return `Request failed (HTTP ${status}): ${detail}`;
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
          throw new Error(friendlyError(response.status, "The service returned invalid JSON."));
        }
      }
    }

    if (!response.ok) {
      const errorField = payload?.error;
      const reason = (typeof errorField === "string" ? errorField : errorField?.message)
        || errorField?.code
        || payload?.message
        || cleanHtmlText(text)
        || response.statusText;
      throw new Error(friendlyError(response.status, String(reason)));
    }

    if (!isJson || !payload || typeof payload !== "object") {
      throw new Error(friendlyError(response.status, "The service returned an unexpected response."));
    }
    return payload;
  }

  async function postJson(url, body) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      return await readJsonResponse(response);
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error(`The downloader timed out after ${CONFIG.requestTimeoutMs / 1000} seconds.`);
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function safeHttpUrl(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function cleanFilename(value, fallback = "facebook-video") {
    const filename = String(value || fallback)
      .replace(/\.[a-zA-Z0-9]{1,8}$/, "")
      .normalize("NFKC")
      .replace(/[\\/:*?"<>|]+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    return filename || fallback;
  }

  function cobaltError(payload) {
    const error = payload?.error;
    const code = typeof error === "string" ? error : error?.code;
    const message = typeof error === "object" ? error?.message : "";
    const details = [message, code].filter(Boolean).join(" — ");
    const reason = details || "The video could not be processed by the public downloader.";
    if (/rate.?limit|too many requests/i.test(reason)) {
      return new Error(`The public downloader is rate-limited. Please try again later. ${reason}`);
    }
    if (/private|unavailable|blocked|not.?supported/i.test(reason)) {
      return new Error(`The video may be private, unavailable, or unsupported. ${reason}`);
    }
    return new Error(reason);
  }

  function normalizeCobaltResponse(payload) {
    if (payload.status === "error" || payload.error) {
      throw cobaltError(payload);
    }

    let download = payload;
    if (!safeHttpUrl(download.url) && Array.isArray(payload.picker)) {
      download = payload.picker.find((item) => item?.type === "video" && safeHttpUrl(item.url))
        || payload.picker.find((item) => safeHttpUrl(item?.url));
    }
    const directUrl = safeHttpUrl(download?.url);
    if (!directUrl) {
      throw new Error("The public downloader did not return a valid video download link.");
    }

    const filename = typeof download.filename === "string" ? download.filename : "";
    return {
      url: directUrl,
      filename,
      title: typeof payload.title === "string" ? payload.title : cleanFilename(filename),
      thumbnail: safeHttpUrl(payload.thumbnail || payload.thumbnailUrl),
      duration: Number.isFinite(Number(payload.duration)) ? Number(payload.duration) : null
    };
  }

  async function fetchFromCobalt(cleanUrl, options = {}) {
    const requestBody = {
      url: cleanUrl,
      downloadMode: options.downloadMode || "video",
      filenamePattern: "classic"
    };
    if (requestBody.downloadMode === "audio") {
      requestBody.audioFormat = options.audioFormat || "mp3";
    } else {
      requestBody.videoQuality = options.videoQuality || "1080";
    }

    const payload = await postJson(CONFIG.cobaltApiBaseUrl, requestBody);
    return normalizeCobaltResponse(payload);
  }

  function normalizeCustomBackend(payload) {
    if (payload?.ok !== true || !payload.data || typeof payload.data !== "object") {
      const error = payload?.error;
      const detail = typeof error === "string" ? error : error?.message;
      throw new Error(detail || "The custom backend returned incomplete video details.");
    }

    const formats = Array.isArray(payload.data.formats) ? payload.data.formats : [];
    const normalized = {};
    for (const format of formats) {
      const key = format?.key || format?.format;
      const url = safeHttpUrl(format?.url);
      if (key in FORMAT_OPTIONS && url) {
        normalized[key] = { url, filename: format.filename || "" };
      }
    }

    return {
      title: typeof payload.data.title === "string" ? payload.data.title : "Facebook video",
      thumbnail: safeHttpUrl(payload.data.thumbnail),
      duration: Number.isFinite(Number(payload.data.duration)) ? Number(payload.data.duration) : null,
      formats: normalized,
      customBackend: true
    };
  }

  async function fetchFromCustomBackend(cleanUrl) {
    if (!CONFIG.customBackendUrl) {
      throw new Error("The custom Facebook backend is not configured.");
    }
    const baseUrl = CONFIG.customBackendUrl.replace(/\/+$/, "");
    const payload = await postJson(`${baseUrl}/api/facebook/extract`, { url: cleanUrl });
    return normalizeCustomBackend(payload);
  }

  function setMessage(text, kind = "") {
    message.textContent = text;
    message.className = `message${kind ? ` ${kind}` : ""}`;
  }

  function setLoading(isLoading) {
    submitButton.disabled = isLoading;
    submitButton.classList.toggle("loading", isLoading);
    submitLabel.textContent = isLoading ? "Fetching…" : "Fetch Video";
  }

  function setLink(element, download, formatKey, titleText) {
    if (!download || !safeHttpUrl(download.url)) {
      element.hidden = true;
      element.removeAttribute("href");
      return;
    }
    const extension = formatKey === "mp3" ? "mp3" : formatKey === "m4a" ? "m4a" : "mp4";
    const filename = `${cleanFilename(download.filename || `${titleText}-${formatKey}`)}.${extension}`;
    element.href = safeHttpUrl(download.url);
    element.download = filename;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
    element.hidden = false;
  }

  function showResult(video, cobaltDownload = null) {
    currentTitle = cleanFilename(video.title);
    title.textContent = video.title || "Facebook video";
    duration.textContent = Number.isFinite(video.duration) && video.duration >= 0
      ? `Duration: ${formatDuration(video.duration)}`
      : "Duration unavailable from this public service";

    const thumbnailUrl = safeHttpUrl(video.thumbnail);
    cover.hidden = !thumbnailUrl;
    coverPlaceholder.hidden = Boolean(thumbnailUrl);
    cover.removeAttribute("src");
    if (thumbnailUrl) cover.src = thumbnailUrl;

    for (const link of formatLinks) {
      const key = link.dataset.format;
      const directDownload = key === "hd1080" && cobaltDownload
        ? cobaltDownload
        : video.formats?.[key];

      if (directDownload) {
        setLink(link, directDownload, key, currentTitle);
        link.onclick = null;
      } else if (video.customBackend) {
        setLink(link, null, key, currentTitle);
        link.onclick = null;
      } else {
        link.href = "#";
        link.hidden = false;
        link.removeAttribute("download");
        link.onclick = (event) => handleFormatDownload(event, key, link);
      }
    }

    result.classList.add("visible");
  }

  function formatDuration(seconds) {
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remaining = total % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
      : `${minutes}:${String(remaining).padStart(2, "0")}`;
  }

  async function handleFormatDownload(event, key, link) {
    event.preventDefault();
    if (!currentVideoUrl || !FORMAT_OPTIONS[key]) return;

    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    link.setAttribute("aria-disabled", "true");
    link.textContent = "Preparing download…";
    setMessage(`Preparing ${FORMAT_OPTIONS[key].label} download…`);

    try {
      let download;
      try {
        download = await fetchFromCobalt(currentVideoUrl, FORMAT_OPTIONS[key]);
      } catch (primaryError) {
        if (!CONFIG.customBackendUrl) throw primaryError;
        const fallback = await fetchFromCustomBackend(currentVideoUrl);
        download = fallback.formats[key];
        if (!download) {
          throw new Error(`${primaryError.message} The custom backend does not provide ${FORMAT_OPTIONS[key].label}.`);
        }
      }

      if (popup) {
        popup.location.replace(download.url);
        setMessage("Your download is ready in a new tab.", "success");
      } else {
        setLink(link, download, key, currentTitle);
        link.onclick = null;
        setMessage("Allow pop-ups, then select this download button again.", "error");
      }
    } catch (error) {
      popup?.close();
      setMessage(error instanceof Error ? error.message : "The download could not be prepared.", "error");
    } finally {
      link.removeAttribute("aria-disabled");
      link.textContent = FORMAT_OPTIONS[key].label;
    }
  }

  window.MediaFlowFacebook = Object.freeze({ parseFacebookUrl });

  if (!form) return;

  input.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") || "";
    window.setTimeout(() => {
      setMessage(
        parseFacebookUrl(text) ? "" : "Enter a valid Facebook video link, such as https://fb.watch/…",
        parseFacebookUrl(text) ? "" : "error"
      );
    }, 0);
  });

  document.querySelector("#paste-button").addEventListener("click", async () => {
    try {
      input.value = await navigator.clipboard.readText();
      input.focus();
      setMessage(parseFacebookUrl(input.value) ? "Link pasted from clipboard." : "Enter a valid Facebook video link.", parseFacebookUrl(input.value) ? "" : "error");
    } catch {
      setMessage("Clipboard access was denied. Paste the link into the field manually.", "error");
      input.focus();
    }
  });

  document.querySelector("#clear-button").addEventListener("click", () => {
    input.value = "";
    result.classList.remove("visible");
    setMessage("");
    input.focus();
  });

  input.addEventListener("input", () => {
    if (!input.value.trim()) {
      setMessage("");
      return;
    }
    if (parseFacebookUrl(input.value)) setMessage("");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    result.classList.remove("visible");
    const parsed = parseFacebookUrl(input.value);
    if (!parsed) {
      setMessage("Enter a valid Facebook video link, such as https://fb.watch/…", "error");
      input.focus();
      return;
    }

    currentVideoUrl = parsed.cleanUrl;
    setLoading(true);
    setMessage("Contacting the public video service…");

    try {
      let video;
      let cobaltDownload = null;
      try {
        cobaltDownload = await fetchFromCobalt(parsed.cleanUrl, FORMAT_OPTIONS.hd1080);
        video = {
          title: cobaltDownload.title,
          thumbnail: cobaltDownload.thumbnail,
          duration: cobaltDownload.duration,
          formats: { hd1080: cobaltDownload }
        };
      } catch (primaryError) {
        if (!CONFIG.customBackendUrl) throw primaryError;
        setMessage("Public service unavailable. Trying the configured custom backend…");
        try {
          video = await fetchFromCustomBackend(parsed.cleanUrl);
        } catch (fallbackError) {
          throw new Error(`Public service: ${primaryError.message} Custom backend: ${fallbackError.message}`);
        }
      }

      showResult(video, cobaltDownload);
      setMessage("Video details are ready. Choose an available download.", "success");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not retrieve this Facebook video.", "error");
    } finally {
      setLoading(false);
    }
  });
})();
