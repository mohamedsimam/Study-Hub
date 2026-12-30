const CACHE_NAME = "study-hub-pwa-v6";
const RSC_CACHE_NAME = "study-hub-rsc-v6";
const STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
];
const APP_SHELL_ROUTES = [
  "/",
  "/dashboard",
  "/daily-tracker",
  "/timetable",
  "/terms",
  "/tasks",
  "/timer",
  "/history",
  "/analytics",
  "/sleep-analytics",
  "/exams",
  "/exam-analytics",
  "/notifications",
  "/settings",
  "/profile",
  "/login",
  "/signup",
];

function extractStaticAssetUrls(html) {
  const assets = new Set();
  const re = /["'](\/_next\/static\/[^"'\s<>]+)["']/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    assets.add(match[1]);
  }
  return Array.from(assets);
}

async function precacheRoutesAndChunks(cache) {
  const discoveredAssets = new Set();

  await Promise.allSettled(
    STATIC_ASSETS.map(async (assetUrl) => {
      const res = await fetch(assetUrl, { cache: "reload" });
      if (res && res.ok && !res.redirected) {
        await cache.put(assetUrl, res.clone());
      }
    })
  );

  await Promise.allSettled(
    APP_SHELL_ROUTES.map(async (route) => {
      const res = await fetch(route, {
        cache: "reload",
        credentials: "same-origin",
      });
      const contentType = res.headers.get("content-type") || "";
      if (res && res.ok && !res.redirected && contentType.includes("text/html")) {
        const htmlText = await res.clone().text();
        await cache.put(route, res);
        for (const asset of extractStaticAssetUrls(htmlText)) {
          discoveredAssets.add(asset);
        }
      }
    })
  );

  const assetList = Array.from(discoveredAssets);
  for (let i = 0; i < assetList.length; i += 8) {
    const chunk = assetList.slice(i, i + 8);
    await Promise.allSettled(
      chunk.map(async (assetUrl) => {
        const existing = await cache.match(assetUrl);
        if (existing) return;
        const res = await fetch(assetUrl, { cache: "default" });
        if (res && res.ok && !res.redirected) {
          await cache.put(assetUrl, res);
        }
      })
    );
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => precacheRoutesAndChunks(cache).catch(() => undefined))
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
            .filter((key) => key !== CACHE_NAME && key !== RSC_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>STUDY HUB — Offline</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0a0f1a; color: #f1f5f9; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
    .card { max-width: 380px; background: #101726; border: 1px solid rgba(148,163,184,0.2); border-radius: 16px; padding: 24px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #94a3b8; line-height: 1.5; margin: 0 0 18px; }
    .actions { display: flex; gap: 10px; justify-content: center; }
    button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 10px 16px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #1e293b; color: #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>You are offline</h1>
    <p>Open STUDY HUB once while online so this device can keep all pages and offline data ready.</p>
    <div class="actions">
      <button onclick="window.location.reload()">Reload</button>
      <button class="secondary" onclick="window.history.back()">Back</button>
    </div>
  </div>
</body>
</html>`;

async function toNonRedirectedResponse(response) {
  if (!response) return null;
  if (!response.redirected) return response;
  const body = await response.clone().arrayBuffer();
  const headers = new Headers(response.headers);
  return new Response(body, {
    status: response.status || 200,
    statusText: response.statusText || "OK",
    headers,
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept HMR or API requests (handled by client offline sync bridge)
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/webpack-hmr")
  ) {
    return;
  }

  // Handle Next.js App Router RSC requests with a dedicated non-HTML cache
  if (
    url.searchParams.has("_rsc") ||
    request.headers.get("rsc") ||
    request.headers.get("next-router-state-tree")
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const contentType = response.headers.get("content-type") || "";
          if (
            response &&
            response.ok &&
            !response.redirected &&
            !contentType.includes("text/html")
          ) {
            const copyForExact = response.clone();
            const copyForPath = response.clone();
            caches.open(RSC_CACHE_NAME).then((cache) => {
              cache.put(request, copyForExact).catch(() => undefined);
              cache.put(url.pathname, copyForPath).catch(() => undefined);
            });
          }
          return response;
        })
        .catch(async () => {
          try {
            const rscCache = await caches.open(RSC_CACHE_NAME);
            const exact = await rscCache.match(request);
            if (exact) return exact;
            const byPath = await rscCache.match(url.pathname);
            if (byPath) return byPath;
          } catch {
            // Fall through to 504 so Next.js safely falls back to document navigation
          }
          return new Response("", { status: 504 });
        })
    );
    return;
  }

  // Network-first navigations, with cached route or shell fallback offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const contentType = response.headers.get("content-type") || "";
          if (
            response &&
            response.ok &&
            !response.redirected &&
            contentType.includes("text/html")
          ) {
            const copyByReq = response.clone();
            const copyByPath = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, copyByReq).catch(() => undefined);
              cache.put(url.pathname, copyByPath).catch(() => undefined);
            });
          }
          return response;
        })
        .catch(async () => {
          try {
            const cache = await caches.open(CACHE_NAME);
            const candidates = [
              await cache.match(request),
              await cache.match(url.pathname),
              await cache.match("/"),
              await cache.match("/dashboard"),
              await cache.match("/timer"),
            ];
            for (const candidate of candidates) {
              const safe = await toNonRedirectedResponse(candidate);
              if (safe) return safe;
            }
          } catch {
            // Fall back to OFFLINE_HTML
          }
          return new Response(OFFLINE_HTML, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        })
    );
    return;
  }

  // Cache static hashed JS/CSS chunks, manifest, and icons cache-first with safe error handling
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && response.ok && !response.redirected) {
            cache.put(request, response.clone()).catch(() => undefined);
          }
          return response;
        } catch {
          return new Response("", { status: 504 });
        }
      })
    );
  }
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "STUDY HUB Reminder",
    body: "You have an academic reminder.",
    url: "/notifications",
  };
  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: payload.url || "/dashboard" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || "/dashboard";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ("focus" in client) {
            client.navigate(targetUrl);
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
