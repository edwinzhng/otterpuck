/// <reference lib="webworker" />
export {};

declare const self: ServiceWorkerGlobalScope;
declare const OFFLINE_VERSION: string;
declare const OFFLINE_ASSETS: readonly {
  url: string;
  integrity: string;
  bundled: boolean;
}[];
declare const OFFLINE_RUNTIME_ASSETS: Readonly<Record<string, string>>;

const shellPrefix = "otterpuck-shell-";
const cacheName = `${shellPrefix}${OFFLINE_VERSION}`;
const assetCacheName = "otterpuck-assets-v1";
const paths = new Set(OFFLINE_ASSETS.map((asset): string => asset.url));
const runtimeAssets = new Set(
  Object.entries(OFFLINE_RUNTIME_ASSETS).map(
    ([url, version]): string => `${url}?v=${version}`,
  ),
);

self.addEventListener("install", (event: ExtendableEvent): void => {
  event.waitUntil(
    (async (): Promise<void> => {
      const cache = await caches.open(cacheName);
      try {
        await cache.addAll(
          OFFLINE_ASSETS.map(
            ({ url, integrity, bundled }): Request =>
              new Request(url, {
                integrity,
                cache: bundled ? "force-cache" : "no-cache",
              }),
          ),
        );
      } catch (error) {
        await caches.delete(cacheName);
        throw error;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event: ExtendableEvent): void => {
  event.waitUntil(
    (async (): Promise<void> => {
      for (const name of await caches.keys())
        if (
          name.startsWith("otterpuck-offline-") ||
          (name.startsWith(shellPrefix) && name !== cacheName)
        )
          await caches.delete(name);
      const assetCache = await caches.open(assetCacheName);
      for (const request of await assetCache.keys()) {
        const url = new URL(request.url);
        if (!runtimeAssets.has(`${url.pathname}${url.search}`))
          await assetCache.delete(request);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event: FetchEvent): void => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = url.pathname === "/index.html" ? "/" : url.pathname;
  const runtimeAsset = runtimeAssets.has(`${path}${url.search}`);
  if (!paths.has(path) && !runtimeAsset) return;
  if (request.headers.has("Range")) return;
  event.respondWith(
    (async (): Promise<Response> => {
      const cache = await caches
        .open(runtimeAsset ? assetCacheName : cacheName)
        .catch(() => undefined);
      if (!cache) return fetch(request);
      const key = runtimeAsset ? request : path;
      const cached = await cache.match(key).catch(() => undefined);
      if (cached) return cached;
      const response = await fetch(request);
      // Stream the model to the player even if offline storage is slow or full.
      if (runtimeAsset && response.status === 200)
        event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
      return response;
    })(),
  );
});
