// Service worker: network-first for the app shell (the cache is only an offline
// fallback), network-only for everything dynamic.

const CACHE = 'gh-streaks-v2';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/js/app.js',
  '/js/api.js',
  '/js/ui.js',
  '/js/dashboard.js',
  '/js/compare.js',
  '/js/settings.js',
  '/js/streaks.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Everything outside the app shell (API, auth, badges, health) goes straight
  // to the network.
  if (!ASSETS.includes(url.pathname)) return;

  // Network-first, so a deploy reaches returning visitors on their next load.
  // Keyed by path: "/?user=a" and "/?user=b" are the same document.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(url.pathname)) || Response.error())
  );
});
