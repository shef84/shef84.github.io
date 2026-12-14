const API_ENDPOINT = "https://YOUR_RAPIDAPI_HOST.example.com/video";
const API_HOST = "YOUR_RAPIDAPI_HOST";

const corsHeaders = (env) => ({
  "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
});

function jsonResponse(body, status, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(env),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function extractYouTubeVideoId(value) {
  if (typeof value !== "string" || !value.trim()) return null;

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const youtubeHosts = new Set([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
  ]);

  let id = null;

  if (host === "youtu.be") {
    id = url.pathname.split("/").filter(Boolean)[0];
  } else if (youtubeHosts.has(host)) {
    const parts = url.pathname.split("/").filter(Boolean);

    if (url.pathname === "/watch") {
      id = url.searchParams.get("v");
    } else if (["shorts", "embed", "live"].includes(parts[0])) {
      id = parts[1];
    }
  }

  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

class MediaProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function mapMediaResponse(payload) {
  const media = payload?.data ?? payload?.result ?? payload;
  const formats = media?.formats;

  if (
    !media ||
    typeof media.title !== "string" ||
    typeof (media.channel ?? media.author) !== "string" ||
    media.duration == null ||
    typeof (media.thumbnail ?? media.thumbnails?.[0]?.url) !== "string" ||
    !Array.isArray(formats)
  ) {
    throw new MediaProviderError("Media provider returned an invalid response.", 502);
  }

  return {
    title: media.title,
    channel: media.channel ?? media.author,
    duration: media.duration,
    thumbnail: media.thumbnail ?? media.thumbnails[0].url,
    formats: formats
      .filter((format) => typeof format?.url === "string")
      .map((format) => ({
        quality: format.quality ?? format.label ?? "",
        format: format.format ?? format.ext ?? "",
        url: format.url,
        mimeType: format.mimeType ?? format.mime_type ?? "",
        size: format.size ?? format.filesize ?? null,
      })),
  };
}

export async function fetchMediaStreams(videoId, env) {
  if (!env.RAPIDAPI_KEY) {
    throw new MediaProviderError("Media provider is not configured.", 500);
  }

  let response;
  try {
    const endpoint = new URL(API_ENDPOINT);
    endpoint.searchParams.set("videoId", videoId);

    response = await fetch(endpoint, {
      headers: {
        "X-RapidAPI-Key": env.RAPIDAPI_KEY,
        "X-RapidAPI-Host": API_HOST,
      },
    });
  } catch {
    throw new MediaProviderError("Unable to reach the media provider.", 502);
  }

  if (response.status === 429) {
    throw new MediaProviderError("Media provider rate limit exceeded.", 429);
  }

  if (response.status === 404 || response.status === 410) {
    throw new MediaProviderError("Video is unavailable.", 404);
  }

  if (!response.ok) {
    throw new MediaProviderError("Media provider request failed.", 502);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new MediaProviderError("Media provider returned an invalid response.", 502);
  }

  return mapMediaResponse(payload);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    const requestUrl = new URL(request.url);
    if (requestUrl.pathname !== "/api/media") {
      return jsonResponse({ error: "Not found." }, 404, env);
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405, env);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400, env);
    }

    const videoId = extractYouTubeVideoId(body?.url);
    if (!videoId) {
      return jsonResponse({ error: "A valid YouTube video URL is required." }, 400, env);
    }

    try {
      const media = await fetchMediaStreams(videoId, env);
      return jsonResponse(media, 200, env);
    } catch (error) {
      if (error instanceof MediaProviderError) {
        return jsonResponse({ error: error.message }, error.status, env);
      }

      return jsonResponse({ error: "Unable to retrieve video details." }, 502, env);
    }
  },
};
