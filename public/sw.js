// Keeps one whole copy of the app so it opens with no network.
// Work is never cached here: that lives in IndexedDB and reaches the server over a WebSocket.
const CACHE = 'waypoint-shell';
const SHELL = '/';

/** Store a page only together with every file it needs, so the copy is never half new. */
async function keep(response) {
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('text/html')) return;
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const f of files) if (!(await cache.match(f))) missing.push(f);
  await cache.addAll(missing);
  await cache.put(SHELL, response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname !== SHELL && !files.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch(SHELL, { cache: 'no-store' }).then(keep).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function page(event) {
  const cached = await caches.match(SHELL, { cacheName: CACHE });
  const fresh = fetch(event.request).then((response) => {
    if (response.status >= 500) throw new Error('server error');
    event.waitUntil(keep(response.clone()).catch(() => {}));
    return response;
  });
  if (!cached) return fresh;
  // A network that hangs is as bad as none, so a slow answer loses to the saved copy.
  event.waitUntil(fresh.catch(() => {}));
  const slow = new Promise((done) => setTimeout(() => done(cached.clone()), 3000));
  return Promise.race([fresh, slow]).catch(() => cached.clone());
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (event.request.mode === 'navigate') event.respondWith(page(event));
  else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(event.request, { cacheName: CACHE }).then((hit) => hit ?? fetch(event.request)));
  }
});
