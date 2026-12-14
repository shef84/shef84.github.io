/**
 * Cloudflare Worker API for Clipdrop.
 *
 * Configure RAPIDAPI_ENDPOINT, RAPIDAPI_KEY, RAPIDAPI_HOST, and optionally
 * ALLOWED_ORIGIN in the Worker environment. The configured provider is
 * expected to accept { url } and return videoUrl, audioUrl, thumbnailUrl,
 * creator, caption, and optionally title. Adapt normalizeProviderResponse()
 * if your chosen provider uses a different response shape.
 */

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function corsHeaders(request, env) {
  const requestOrigin = request.headers.get("Origin");
  const allowedOrigin = env.ALLOWED_ORIGIN || "*";
  const originAllowed = allowedOrigin === "*" || requestOrigin === allowedOrigin;

  return {
    "Access-Control-Allow-Origin": originAllowed ? (allowedOrigin === "*" ? "*" : allowedOrigin) : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(request, env, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...corsHeaders(request, env) },
  });
}

function validateTikTokUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;

  try {
    const url = new URL(value);
    const isTikTokHost = url.hostname === "tiktok.com" || url.hostname.endsWith(".tiktok.com");
    if (url.protocol !== "https:" || !isTikTokHost || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Provider adapter: isolate provider-specific request and response formats here.
 * The API endpoint must be configured by the operator, never supplied by a user.
 */
async function fetchVideoMetadata(videoUrl, env) {
  if (!env.RAPIDAPI_ENDPOINT || !env.RAPIDAPI_KEY || !env.RAPIDAPI_HOST) {
    throw new Error("The video provider is not configured.");
  }

  let endpoint;
  try {
    endpoint = new URL(env.RAPIDAPI_ENDPOINT);
  } catch {
    throw new Error("The configured provider endpoint is invalid.");
  }
  if (endpoint.protocol !== "https:") {
    throw new Error("The provider endpoint must use HTTPS.");
  }

  const providerResponse = await fetch(endpoint.href, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-RapidAPI-Key": env.RAPIDAPI_KEY,
      "X-RapidAPI-Host": env.RAPIDAPI_HOST,
    },
    body: JSON.stringify({ url: videoUrl }),
  });

  if (!providerResponse.ok) {
    if (providerResponse.status === 404 || providerResponse.status === 410) {
      throw new Error("Video not found. It may be private or unavailable.");
    }
    throw new Error(`Video provider request failed (${providerResponse.status}).`);
  }

  let payload;
  try {
    payload = await providerResponse.json();
  } catch {
    throw new Error("The video provider returned an invalid response.");
  }
  return normalizeProviderResponse(payload);
}

function normalizeProviderResponse(payload) {
  // Map these fields to the schema returned by the RapidAPI product you choose.
  const data = payload?.data ?? payload?.result ?? payload;
  const result = {
    videoUrl: data?.videoUrl ?? data?.video_url ?? data?.play ?? data?.download_url,
    audioUrl: data?.audioUrl ?? data?.audio_url ?? data?.music,
    thumbnailUrl: data?.thumbnailUrl ?? data?.thumbnail ?? data?.cover,
    creator: data?.creator ?? data?.author?.username ?? data?.author?.unique_id,
    caption: data?.caption ?? data?.description ?? data?.title,
    title: data?.title ?? data?.description ?? "TikTok video",
  };

  for (const key of ["videoUrl", "audioUrl", "thumbnailUrl"]) {
    if (result[key] && !isHttpUrl(result[key])) result[key] = null;
  }
  if (!result.videoUrl) {
    throw new Error("Video not found. It may be private or unavailable.");
  }
  return result;
}

function isHttpUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/download") {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return jsonResponse(request, env, { error: "Not found." }, 404);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (request.method !== "POST") {
      return jsonResponse(request, env, { error: "Method not allowed." }, 405);
    }

    const origin = request.headers.get("Origin");
    if (env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) {
      return jsonResponse(request, env, { error: "Origin not allowed." }, 403);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(request, env, { error: "Request body must be valid JSON." }, 400);
    }

    const videoUrl = validateTikTokUrl(body?.url);
    if (!videoUrl) {
      return jsonResponse(request, env, { error: "Enter a valid HTTPS TikTok video URL." }, 400);
    }

    try {
      const metadata = await fetchVideoMetadata(videoUrl.href, env);
      return jsonResponse(request, env, metadata);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to fetch video metadata.";
      const status = message.includes("not configured") ? 503 : 422;
      return jsonResponse(request, env, { error: message }, status);
    }
  },
};
