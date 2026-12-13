// Network first, cache fallback: the latest version when online, still opens offline.
// GitHub Pages lets browsers reuse files for 10 minutes (max-age=600), which can mix a new
// index.html with an old app.js right after a deploy. So every fetch here asks the server
// ("no-cache"): unchanged files come back as a cheap 304.
// Bump the version when the file list changes; old caches are deleted on activate.
const CACHE = "evens-v1";
const FILES = [
  "./",
  "index.html",
  "manifest.json",
  "assets/style.css",
  "assets/app.js",
  "assets/logic.js",
  "assets/icons/icon-180.png",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // The URL, not the request: a navigation request can't take the cache option.
    fetch(e.request.url, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(e.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches
          .match(e.request, { ignoreSearch: true })
          .then((hit) => hit || (e.request.mode === "navigate" ? caches.match("./") : undefined))
          .then((hit) => hit || Response.error()),
      ),
  );
});
