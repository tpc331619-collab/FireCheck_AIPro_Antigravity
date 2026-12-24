const CACHE_NAME = 'firecheck-cache-v3.0.8';

self.addEventListener('install', (event) => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        Promise.all([
            caches.keys().then((cacheNames) => {
                return Promise.all(
                    cacheNames.map((name) => {
                        if (name !== CACHE_NAME) {
                            return caches.delete(name);
                        }
                    })
                );
            }),
            self.clients.claim()
        ])
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Skip non-GET requests
    if (event.request.method !== 'GET') return;

    // Skip Chrome extension requests or other protocols
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    // Skip Service Worker caching on localhost / LAN dev servers to prevent stale code on mobile testing
    if (
        url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        /^192\.168\./.test(url.hostname) ||
        /^10\./.test(url.hostname) ||
        /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(url.hostname)
    ) {
        return;
    }

    // Firebase Data & External APIs - Let SDK / browser handle directly
    if (url.hostname.includes('firestore.googleapis.com') ||
        url.hostname.includes('googleapis.com') ||
        url.hostname.includes('github.com')) {
        return;
    }

    // Strategy 1: Network-First for JS & CSS so mobile devices ALWAYS run the latest deployed code (fallback to cache offline)
    if (event.request.destination === 'script' || event.request.destination === 'style') {
        event.respondWith(
            fetch(event.request)
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                        const clone = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    }
                    return networkResponse;
                })
                .catch(() => caches.match(event.request))
        );
        return;
    }

    // Strategy 2: Stale-While-Revalidate for static Images & Fonts
    if (event.request.destination === 'image' || event.request.destination === 'font') {

        event.respondWith(
            caches.open(CACHE_NAME).then((cache) => {
                return cache.match(event.request).then((cachedResponse) => {
                    const fetchPromise = fetch(event.request).then((networkResponse) => {
                        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                            cache.put(event.request, networkResponse.clone());
                        }
                        return networkResponse;
                    }).catch(() => {
                        return cachedResponse;
                    });

                    return cachedResponse || fetchPromise;
                });
            })
        );
        return;
    }

    // Strategy 2: Network First for HTML and others (Navigation)
    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request).catch(() => {
                return caches.match(event.request);
            })
        );
        return;
    }
});
