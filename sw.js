/*
 * RUNMAN PIXEL — service worker для PWA и офлайн-режима.
 *
 * После обновления игры поднимите CACHE_VERSION: старый кеш удалится,
 * новый install скачает актуальные wasm/js. HTML идёт network-first, чтобы
 * онлайн всегда открывалась свежая оболочка. wasm/js/manifest —
 * stale-while-revalidate: холодный старт сразу берёт кеш и обновляет его в
 * фоне, не задерживая первый кадр на мобильной сети.
 */
const CACHE_VERSION = "runman-pixel-8169b08";
const CORE_ASSETS = [
  "./index.html",
  "./manifest.webmanifest",
  "./mq_js_bundle.js",
  "./mobile.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./game.wasm"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, fallbackUrl, ignoreSearch) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (_) {
    const cached = await cache.match(request, { ignoreSearch: !!ignoreSearch });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return new Response("Offline", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  if (cached) {
    // Тихо обновляем кеш в фоне, не задерживая текущий кадр.
    fetch(request)
      .then((response) => {
        if (response && response.ok) cache.put(request, response.clone());
      })
      .catch(() => {});
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (_) {
    return new Response("", { status: 504 });
  }
}

/**
 * Сразу отдаёт кеш, а свежую версию докачивает в фоне. Первый запуск без
 * кеша ждёт сеть; обновление живёт в event.waitUntil, чтобы браузер не убил
 * service worker до записи в кеш.
 */
async function staleWhileRevalidate(request, event, ignoreSearch) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request, { ignoreSearch: !!ignoreSearch });
  const update = fetch(request)
    .then(async (response) => {
      if (response && response.ok) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(update);
    return cached;
  }

  const response = await update;
  if (response) return response;
  return new Response("", { status: 504 });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Навигация: свежий index.html онлайн, кеш — офлайн.
  if (request.mode === "navigate" || url.pathname.endsWith(".html")) {
    event.respondWith(networkFirst(request, "./index.html", false));
    return;
  }

  // wasm грузится с ?v=timestamp, поэтому кеш ищем без query. Отдаём его
  // сразу из кеша и обновляем в фоне — это убирает сетевую задержку старта.
  if (url.pathname.endsWith(".wasm")) {
    event.respondWith(staleWhileRevalidate(request, event, true));
    return;
  }

  // JS и манифест обновляются так же: установленная PWA запускается с
  // локальной копии, а новая версия подхватывается к следующему запуску.
  // CACHE_VERSION всё равно штампуется SHA на деплое и чистит старьё.
  if (url.pathname.endsWith(".js") || url.pathname.endsWith(".webmanifest")) {
    event.respondWith(staleWhileRevalidate(request, event, false));
    return;
  }

  event.respondWith(cacheFirst(request));
});
