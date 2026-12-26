const CACHE = 'moneybook-v63';
const ASSETS = [
  './',
  './index.html',
  './css/app.css?v=63',
  './js/platform.js?v=63',
  './js/backup.js?v=63',
  './js/storage.js?v=63',
  './js/core.js?v=63',
  './js/plan.js?v=63',
  './js/entry.js?v=63',
  './js/updates.js?v=63',
  './js/app.js?v=63',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-32.png',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('moneybook-') && k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const req = e.request.mode === 'navigate' ? './index.html' : e.request;
    return (await cache.match(req)) || fetch(e.request);
  }));
});
