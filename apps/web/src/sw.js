/* App shell only. School data never enters the Cache API: /api/ is not touched here,
   and the encrypted offline store in src/lib/offline.ts decides what may be kept. */
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const CACHE = `evx-shell-${VERSION}`;
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('evx-shell-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(caches.match('/', { cacheName: CACHE }).then((r) => r ?? fetch(e.request))); return; }
  e.respondWith(caches.match(e.request, { cacheName: CACHE, ignoreSearch: true }).then((r) => r ?? fetch(e.request)));
});
