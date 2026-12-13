// One service worker for every app in this repo. Each app registers it as sw.js?app=<id> ('' = the root app)
// with its own scope; caches are per app so one app never evicts another's files.
const APP = new URL(self.location).searchParams.get('app') || '';
const BASE = APP ? APP + '/' : '';
const CACHE = `pasado-${APP || 'es'}-v22`;
const CORE = [BASE || './', BASE + 'index.html', BASE + 'manifest.webmanifest', BASE + 'data/challenges.json',
  'src/style.css', 'src/app.js', 'src/types.js', 'src/srs.js', 'src/store.js', 'src/history.js', 'src/sync.js', 'src/version.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    const manifest = await (await fetch(BASE + 'data/challenges.json')).json();
    await c.addAll(manifest.map(m => BASE + 'data/' + m.file));
  })());
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(`pasado-${APP || 'es'}-`) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;   // never cache cross-origin (Supabase) responses
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
