const CACHE_NAME = 'masaad-pos-install-v2';
const OFFLINE_URL = new URL('./offline.html', self.location.href).pathname;

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.add(OFFLINE_URL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(key => key.startsWith('masaad-pos-install-') && key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin ||
        request.mode !== 'navigate') return;

    // The Windows POS runs on its own localhost server. Let the browser handle
    // a stopped local server instead of replacing the POS page with the mobile
    // app's offline screen.
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return;

    event.respondWith(
        fetch(request).catch(async () => {
            const offlinePage = await caches.match(OFFLINE_URL);
            return offlinePage || Response.error();
        })
    );
});
