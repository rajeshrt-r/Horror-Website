/* ============================================================
   sw.js - RKS Mystery World service worker
   ------------------------------------------------------------
   Strategy
     - App shell (HTML, CSS, JS, images) : cache-first with a background
       refresh, so the archive opens instantly and works offline.
     - /api/chat                        : NEVER cached (live AI answers).
     - Everything else                  : network first.
   ============================================================ */

const VERSION = "v9";
const CACHE_NAME = `rks-mystery-world-${VERSION}`;

const SHELL = [
  "/",
  "/index.html",
  "/404.html",
  "/css/site.css",
  "/css/oauth-fix.css",
  "/manifest.json",
  "/data/articles.json",
  "/assets/brand/logo.png",
  "/assets/brand/logo.webp",
  "/assets/brand/favicon.png",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/social/og-cover.png",
  "/js/app.js",
  "/js/theme-boot.js",
  "/js/config.js",
  "/js/utils.js",
  "/js/articles.js",
  "/js/router.js",
  "/js/chatbot.js",
  "/js/auth.js",
  "/js/submissions.js",
  "/js/effects.js",
  "/js/theme.js",
  "/js/dashboard.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        // addAll fails the whole install if one file is missing, so add
        // them individually and ignore the failures.
        Promise.all(
          SHELL.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never cache the AI endpoint.
  if (url.pathname.startsWith("/api/")) return;

  // Cross-origin (fonts etc.) - straight to the network.
  if (url.origin !== self.location.origin) return;

  // Clean URLs: serve the cached shell so the router can boot offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy));
          }
          return response;
        })
        .catch(() => caches.match("/index.html").then((cached) => cached || caches.match("/")))
    );
    return;
  }

  // Case-file data must stay fresh: network first, cache only as an
  // offline fallback. articles.json and the Markdown bodies change when
  // the archive is edited, so a cache-first strategy would serve stale
  // content indefinitely.
  if (url.pathname.startsWith("/data/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || network;
    })
  );
});
