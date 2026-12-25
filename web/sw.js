/* Mochi Blood · Cozy Skies service worker.
   Network-first for same-origin files with HTTP revalidation, falling back to the
   cache offline. The page warms the cache with audio assets after boot. */
const CACHE_NAME = 'mochi-blood-shell-v1';
const SHELL = [
  './',
  './index.html',
  './js/main.js',
  './js/renderer.js',
  './js/audio.js',
  './js/input.js',
  './js/storage.js',
  './js/pwa.js',
  './protocol.generated.js',
  './game.wasm',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        SHELL.map((url) =>
          fetch(new Request(url, { cache: 'reload' })).then((res) => {
            if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
            return cache.put(url, res);
          })
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('mochi-blood-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'WARM' && Array.isArray(data.urls)) {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) =>
        Promise.all(
          data.urls.map((url) =>
            cache.match(url).then((hit) => {
              if (hit) return null;
              return fetch(new Request(url, { cache: 'no-cache' }))
                .then((res) => (res && res.ok ? cache.put(url, res) : null))
                .catch(() => null);
            })
          )
        )
      )
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(networkFirst(req, url));
});

async function networkFirst(req, url) {
  const cache = await caches.open(CACHE_NAME);
  const isCheck = url.searchParams.has('check');
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res && res.ok && res.type === 'basic' && !isCheck) {
      const key = req.mode === 'navigate' ? new Request('./index.html') : req;
      cache.put(key, res.clone()).catch(() => {});
    }
    return res;
  } catch (_) {
    const cached = await cache.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const root = await cache.match('./');
      if (root) return root;
    }
    return Response.error();
  }
}
