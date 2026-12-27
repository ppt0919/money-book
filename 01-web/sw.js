const CACHE = 'moneybook-v68';
const ASSETS = [
  './',
  './index.html',
  './css/app.css?v=68',
  './css/dashboard.css?v=68',
  './css/motion.css?v=68',
  './js/platform.js?v=68',
  './js/backup.js?v=68',
  './js/storage.js?v=68',
  './js/core.js?v=68',
  './js/plan.js?v=68',
  './js/motion.js?v=68',
  './js/entry.js?v=68',
  './js/stat-data.js?v=68',
  './js/profile.js?v=68',
  './js/dashboard.js?v=68',
  './js/updates.js?v=68',
  './js/app.js?v=68',
  './assets/icons/avatar.svg',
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
