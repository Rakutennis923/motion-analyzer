// 程式檔：先抓網路上的新版，沒網路才用存起來的。偵測模型：版本固定，下載一次就存著
const APP = 'motion-app-v5', LIB = 'motion-model-0.10.14';
const FILES = ['./', 'index.html', 'engine.js', 'profile.js', 'pdf.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('motion-') && n !== APP && n !== LIB).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (u.href.startsWith('https://cdn.jsdelivr.net/npm/@mediapipe/') || u.href.startsWith('https://storage.googleapis.com/mediapipe-models/')) {
    e.respondWith(caches.open(LIB).then(async c => { const hit = await c.match(u.href); if (hit) return hit; const r = await fetch(e.request); if (r.ok) e.waitUntil(c.put(u.href, r.clone()).catch(() => { })); return r; }));
  } else if (u.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(APP).then(c => c.put(e.request, k))); } return r; }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) || Response.error()));
  }
});
