/* eslint-env serviceworker */
'use strict';

const buildId = 'METADATA_PUBLISHER_BUILD_ID';
const runtimeStamp = 'METADATA_PUBLISHER_RUNTIME_STAMP';
const immutableAppAssets = new Set(METADATA_PUBLISHER_IMMUTABLE_ASSETS);
const appCachePrefix = 'metadata-publisher-assets-';
const runtimeCachePrefix = 'metadata-publisher-runtime-';
const appCacheName = `${appCachePrefix}${buildId}`;
const runtimeCacheName = `${runtimeCachePrefix}${runtimeStamp}`;
const scopePath = new URL('./', self.location.href).pathname;
const runtimeAssetPattern = new RegExp(`^webr-${runtimeStamp}/`);

const relativePath = (url) => url.pathname.startsWith(scopePath)
    ? url.pathname.slice(scopePath.length)
    : '';

const cacheNameFor = (url) => {
    const path = relativePath(url);
    if (runtimeAssetPattern.test(path)) return runtimeCacheName;
    if (immutableAppAssets.has(path)) return appCacheName;
    return '';
};

const serveCacheFirst = async (event, url) => {
    const cache = await caches.open(cacheNameFor(url));
    const cached = await cache.match(event.request);
    if (cached) return cached;

    const response = await fetch(event.request);
    if (response.ok) {
        event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
    }
    return response;
};

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        const runtimeCache = await caches.open(runtimeCacheName);

        for (const name of names) {
            if (!name.startsWith(appCachePrefix) || name === appCacheName) continue;
            const previous = await caches.open(name);
            for (const request of await previous.keys()) {
                if (!runtimeAssetPattern.test(relativePath(new URL(request.url)))) continue;
                const response = await previous.match(request);
                if (response && !await runtimeCache.match(request)) {
                    await runtimeCache.put(request, response);
                }
            }
        }

        await Promise.all(names
            .filter((name) => (
                (name.startsWith(appCachePrefix) && name !== appCacheName)
                || (name.startsWith(runtimeCachePrefix) && name !== runtimeCacheName)
            ))
            .map((name) => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (
        event.request.method !== 'GET'
        || url.origin !== self.location.origin
        || event.request.headers.has('range')
        || !cacheNameFor(url)
    ) {
        return;
    }
    event.respondWith(serveCacheFirst(event, url));
});
