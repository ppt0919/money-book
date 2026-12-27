const CACHE = 'moneybook-v66';
const ASSETS = [
  './',
  './index.html',
  './css/app.css?v=66',
  './css/dashboard.css?v=66',
  './js/platform.js?v=66',
  './js/backup.js?v=66',
  './js/storage.js?v=66',
  './js/core.js?v=66',
  './js/plan.js?v=66',
  './js/entry.js?v=66',
  './js/stat-data.js?v=66',
  './js/profile.js?v=66',
  './js/dashboard.js?v=66',
  './js/updates.js?v=66',
  './js/app.js?v=66',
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
