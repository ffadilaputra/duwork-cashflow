// A small, hand-written service worker (no Workbox / PWA plugin) so the app
// opens with no connection.
//
// Everything the build produced is stored on install, so the first relaunch
// already works offline - including the SQLite engine and screens not visited
// yet. After that: network first, cache when offline.
//
// Requests to other origins (Apps Script, Supabase) are left untouched; the
// app's own queue and cache handle being offline for those.

// Registered as /sw.js?v=<build id>, so every release gets its own cache.
const CACHE_NAME = `cashflow-shell-${new URL(self.location.href).searchParams.get('v')}`;
const SHELL_URLS = ['/', '/index.html', '/fonts/satoshi-variable.woff2'];

self.addEventListener('install', (event) => {
  // No skipWaiting: a new version waits until the old one's pages are closed,
  // so an open page never loses files it has yet to load.
  event.waitUntil(
    (async () => {
      const built = await (await fetch('/precache.json', { cache: 'no-store' })).json();
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll([...new Set([...SHELL_URLS, ...built])]);
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        // Only a page can stand in for a page; HTML in place of a missing
        // script would fail in a far more confusing way.
        return request.mode === 'navigate' ? caches.match('/index.html') : Response.error();
      })
  );
});
