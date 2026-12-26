// Fresh page if the network answers within 3 seconds, otherwise the saved copy.
const CACHE = 'dad-york';
const PAGE = new URL('./', self.location).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PAGE, { cache: 'reload' }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  const fresh = fetch(e.request).then(async r => {
    if (!r.ok) throw new Error('bad response');
    await (await caches.open(CACHE)).put(PAGE, r.clone());
    return r;
  });
  const saved = () => caches.match(PAGE);
  const slow = new Promise(done => setTimeout(done, 3000)).then(saved);
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(Promise.race([fresh, slow.then(r => r || fresh)]).catch(async () => (await saved()) || Response.error()));
});
