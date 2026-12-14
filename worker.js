const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function isTikTokUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;

  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (hostname === "tiktok.com" || hostname.endsWith(".tiktok.com"));
  } catch {
    return false;
  }
}

function isHttpUrl(value) {
  if (typeof value !== "string" || !value) return false;

  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function mapBackendResponse(payload) {
  const media = payload?.data ?? payload;
  const result = {
    title: media?.title,
    cover: media?.cover,
    hd_video: media?.hd_video,
    audio: media?.audio,
  };

  if (
    typeof result.title !== "string" ||
    !isHttpUrl(result.cover) ||
    !isHttpUrl(result.hd_video) ||
    !isHttpUrl(result.audio)
  ) {
    throw new Error("The parser returned incomplete media details.");
  }

  return result;
}

async function fetchMedia(url, env) {
  if (!env.BACKEND_URL) {
    return { error: "The free media parser is not configured. Set BACKEND_URL.", status: 503 };
  }

  let endpoint;
  try {
    endpoint = new URL("/api/extract", env.BACKEND_URL);
    if (!["http:", "https:"].includes(endpoint.protocol)) {
      throw new Error("Unsupported backend protocol.");
    }
  } catch {
    return { error: "BACKEND_URL must be a valid HTTP(S) URL.", status: 500 };
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      return { error: "The media parser timed out. Please try again.", status: 504 };
    }
    return { error: "Unable to reach the free media parser.", status: 502 };
  }

  if (!response.ok) {
    const status = response.status === 404 || response.status === 422
      ? response.status
      : response.status === 429
        ? 429
        : 502;
    return {
      error: status === 429
        ? "The parser is busy. Please try again shortly."
        : "The parser could not retrieve this TikTok video.",
      status,
    };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { error: "The parser returned an invalid response.", status: 502 };
  }

  try {
    return { media: mapBackendResponse(payload), status: 200 };
  } catch {
    return { error: "The parser returned incomplete media details.", status: 502 };
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const requestUrl = new URL(request.url);
    if (requestUrl.pathname !== "/api/media") {
      return jsonResponse({ error: "Not found." }, 404);
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    if (!isTikTokUrl(body?.url)) {
      return jsonResponse({ error: "A valid HTTPS TikTok URL is required." }, 400);
    }

    const result = await fetchMedia(body.url, env);
    return result.media
      ? jsonResponse(result.media)
      : jsonResponse({ error: result.error }, result.status);
  },
};
