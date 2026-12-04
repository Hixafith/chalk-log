// Chalk Log service worker: cache-first app shell so the app works fully offline.
const VERSION = 'chalk-log-v5'; // keep in step with APP_BUILD in js/app.js
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/util.js', 'js/db.js', 'js/exif.js', 'js/detect.js', 'js/grade.js', 'js/diagram.js', 'js/editor.js', 'js/app.js',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/favicon-32.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))) /* skip the HTTP cache so a new version never precaches stale files */).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    // stale-while-revalidate: answer from cache instantly, refresh the cache in the background
    const net = fetch(req.url, { cache: 'no-cache' }).then(res => { if (res.ok && res.type === 'basic') cache.put(req, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    try { return await net; }
    catch (err) {
      if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
      throw err;
    }
  })());
});
