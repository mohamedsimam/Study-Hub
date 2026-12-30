const CACHE_NAME = "study-hub-pwa-v5";
const RSC_CACHE_NAME = "study-hub-rsc-v5";
const STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
];
const APP_SHELL_ROUTES = [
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
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled([
          ...STATIC_ASSETS.map((url) => cache.add(url)),
          ...APP_SHELL_ROUTES.map((url) => cache.add(url)),
        ])
      )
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
    .card { max-width: 360px; background: #101726; border: 1px solid rgba(148,163,184,0.2); border-radius: 16px; padding: 24px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #94a3b8; line-height: 1.5; margin: 0 0 18px; }
    button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 10px 18px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>You are offline</h1>
    <p>Open STUDY HUB once while online so this device can keep the study timer and saved sessions locally until you reconnect.</p>
    <button onclick="window.location.reload()">Try Again</button>
  </div>
</body>
</html>`;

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
          if (response && response.ok && !contentType.includes("text/html")) {
            const copyForExact = response.clone();
            const copyForPath = response.clone();
            caches.open(RSC_CACHE_NAME).then((cache) => {
              cache.put(request, copyForExact);
              cache.put(url.pathname, copyForPath);
            });
          }
          return response;
        })
        .catch(async () => {
          const rscCache = await caches.open(RSC_CACHE_NAME);
          const exact = await rscCache.match(request);
          if (exact) return exact;
          const byPath = await rscCache.match(url.pathname);
          if (byPath) return byPath;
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
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cached =
            (await cache.match(request)) || (await cache.match(url.pathname));
          if (cached) return cached;
          const dashboardPage = await cache.match("/dashboard");
          if (dashboardPage) return dashboardPage;
          const timerPage = await cache.match("/timer");
          if (timerPage) return timerPage;
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        })
    );
    return;
  }

  // Cache static hashed JS/CSS chunks, manifest, and icons cache-first
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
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
