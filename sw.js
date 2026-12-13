// Offline cache. The list of data files comes from data/challenges.json, so new challenges need no change here.
const CACHE = 'pasado-v13';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'src/style.css', 'src/app.js', 'src/types.js', 'src/srs.js', 'src/store.js', 'src/history.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'data/challenges.json'];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    const manifest = await (await fetch('data/challenges.json')).json();
    await c.addAll(manifest.map(m => 'data/' + m.file));
  })());
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
