// Bumped by scripts/add_expression.py and scripts/generate_audio.py.
// Relative URLs are resolved against this file, so a GitHub Pages
// project site under /<repo>/ caches that subpath and not the domain root.
const VERSION = "14";
const CACHE = `maeil-english-${VERSION}`;

const SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/logic.js",
  "./js/app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./data/expressions.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clearOldCaches());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith(".mp3")) {
    event.respondWith(handleAudio(request));
    return;
  }
  if (url.pathname.endsWith("/data/expressions.json") || request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  const jsonUrl = new URL("data/expressions.json", self.registration.scope).href;
  const cachedJson = await cache.match(jsonUrl);
  if (cachedJson) {
    const data = await cachedJson.json();
    await cacheAudioList(cache, data.expressions || []);
  }
  await self.skipWaiting();
}

async function clearOldCaches() {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith("maeil-english-") && key !== CACHE)
      .map((key) => caches.delete(key))
  );
  await self.clients.claim();
}

async function cacheAudioList(cache, expressions) {
  await Promise.all(
    (expressions || []).map(async (expr) => {
      if (!expr || !expr.id || !/^[a-z0-9-]+$/.test(expr.id)) return;
      const url = new URL(`audio/${expr.id}.mp3`, self.registration.scope).href;
      if (await cache.match(url)) return;
      try {
        const response = await fetch(url);
        if (response.ok) await cache.put(url, response);
      } catch {
        // The player shows a Korean message if a file is still missing offline.
      }
    })
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      await cache.put(request, response.clone());
      if (new URL(request.url).pathname.endsWith("/data/expressions.json")) {
        const data = await copy.json();
        await cacheAudioList(cache, data.expressions || []);
      }
    }
    return response;
  } catch {
    const hit = await cache.match(request);
    if (hit) return hit;
    if (request.mode === "navigate") {
      const home = (await cache.match("./index.html")) || (await cache.match("./"));
      if (home) return home;
    }
    return new Response("오프라인 상태예요.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function handleAudio(request) {
  const cache = await caches.open(CACHE);
  let full = await cache.match(request.url);
  if (!full) {
    const response = await fetch(request.url);
    if (!response.ok) return response;
    await cache.put(request.url, response.clone());
    full = response;
  }
  if (request.headers.has("range")) return sliceRange(request, full);
  return full;
}

async function sliceRange(request, full) {
  const buffer = await full.clone().arrayBuffer();
  const size = buffer.byteLength;
  const parsed = parseRange(request.headers.get("range") || "", size);
  if (!parsed) {
    return new Response(buffer, {
      status: 200,
      headers: audioHeaders(size, full),
    });
  }
  let { start, end } = parsed;
  if (start >= size || start < 0 || end < start) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  end = Math.min(end, size - 1);
  const slice = buffer.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      ...audioHeaders(size, full),
      "Content-Length": String(slice.byteLength),
      "Content-Range": `bytes ${start}-${end}/${size}`,
    },
  });
}

function audioHeaders(size, full) {
  return {
    "Content-Type": full.headers.get("Content-Type") || "audio/mpeg",
    "Content-Length": String(size),
    "Accept-Ranges": "bytes",
  };
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { start, end };
}
