const CACHE_NAME = "mindflow-shell-v1";
const ROOT = "/";
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch(ROOT, { cache: "reload" });
    if (!response.ok) throw new Error("MindFlow shell gagal di-cache.");
    const html = await response.clone().text();
    await cache.put(ROOT, response);
    const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)]
      .map(match => new URL(match[1], self.location.origin))
      .filter(url => url.origin === self.location.origin);
    await Promise.all(assets.map(async url => {
      try {
        const asset = await fetch(url.href, { cache: "reload" });
        if (asset.ok) await cache.put(url.href, asset);
      } catch (error) {
        console.warn("Asset belum dapat di-cache:", url.pathname);
      }
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("mindflow-shell-") && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(CACHE_NAME);
        cache.put(ROOT, response.clone());
        return response;
      } catch {
        return (await caches.match(ROOT)) || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) (await caches.open(CACHE_NAME)).put(request, response.clone());
      return response;
    } catch {
      return Response.error();
    }
  })());
});
