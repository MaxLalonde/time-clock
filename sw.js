// Cache-first so the app opens with no internet. Bump CACHE when any file changes.
const CACHE = "timeclock-v2";
const FILES = ["./", "index.html", "app.js", "ui.js", "admin.js", "core.js", "store.js", "drive.js", "app.css", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
