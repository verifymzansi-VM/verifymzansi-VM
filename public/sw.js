/// <reference lib="webworker" />

/**
 * VerifyMzansi Service Worker — offline support & caching strategy.
 *
 * Strategy:
 *  - Next.js build assets: not handled (the browser fetches them directly;
 *    hashed chunks must never be stale)
 *  - Public images/icons: HTTP cache online, Cache Storage fallback offline
 *  - HTML pages: Network-only with offline fallback; navigations use
 *    Navigation Preload so the request starts while the worker boots
 *  - API calls: Network-only (no caching of dynamic data)
 */

const CACHE_NAME = "verifymzansi-v10-static-offline-cache";
const OFFLINE_SHIELD = "/images/brand-shield-small.png";

const PRECACHE_URLS = [OFFLINE_SHIELD, "/manifest.webmanifest", "/icons/icon-192.png?v=20260924"];

// The page shown when a page load fails offline. It is plain HTML with no
// Next.js scripts: the /offline route, served at another address, hydrates and
// then tries to render that address's page, which cannot load offline and
// stays on "Loading". "Try again" reloads the address the visitor asked for.
const OFFLINE_HTML = `<!doctype html>
<html lang="en-ZA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0b3d2e">
<title>Offline | VerifyMzansi</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f5; --card: #fff; --text: #14201b; --muted: #55605a; --line: #cfd4ce; --green: #0b7a55; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0c1411; --card: #14201b; --text: #eef2ef; --muted: #a9b5ae; --line: #2b3a33; --green: #17a673; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 64px 16px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { width: 100%; max-width: 28rem; padding: 40px 24px; text-align: center; background: var(--card); border: 1px solid var(--line); border-radius: 20px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08); }
  img { width: 64px; height: 64px; }
  h1 { margin: 20px 0 0; font-size: 1.5rem; line-height: 1.2; letter-spacing: -0.01em; }
  p { margin: 8px 0 0; font-size: 0.875rem; line-height: 1.5rem; color: var(--muted); }
  .actions { margin-top: 24px; display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
  a { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 20px; border-radius: 10px; font-weight: 600; font-size: 0.9375rem; text-decoration: none; }
  a:focus-visible { outline: 3px solid var(--green); outline-offset: 2px; }
  .primary { background: var(--green); color: #fff; }
  .secondary { border: 1px solid var(--line); color: var(--text); }
</style>
</head>
<body>
<main>
  <img src="${OFFLINE_SHIELD}" alt="" width="64" height="64">
  <h1>You're offline</h1>
  <p>Check your data or Wi-Fi and try again. Unsaved changes may be lost.</p>
  <div class="actions">
    <a class="primary" href="">Try again</a>
    <a class="secondary" href="/">Go to homepage</a>
  </div>
</main>
</body>
</html>`;

const DEFAULT_NOTIFICATION_ICON = "/icons/icon-192.png?v=20260924";
const DEFAULT_NOTIFICATION_TAG = "verifymzansi-notification";

// @ts-ignore - ServiceWorkerGlobalScope

// ── Install: precache critical assets ────────────────────
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// ── Activate: clean up old caches ────────────────────────
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("verifymzansi-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      // Start navigation requests in parallel with the worker's boot.
      .then(() => self.registration?.navigationPreload?.enable().catch(() => {}))
      .then(() => self.clients.claim())
  );
});

// ── Fetch: route requests to the right strategy ─────────
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET, API routes, and cross-origin
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;

  // Let the HTTP cache handle media, including Range requests. Cache Storage
  // ignores Range when matching and can return an entire cached video instead
  // of the requested segment. It also bypasses expiry and access-control headers.
  if (url.pathname.startsWith("/api/")) return;

  // Next.js build assets are content-hashed and deployment-scoped. Serving an
  // older HTML shell or stale chunk from the service worker can make Safari
  // request deleted files after a deploy ("Loading chunk ... failed").
  // Not handled at all: the browser fetches them as if there were no worker.
  if (url.pathname.startsWith("/_next/static/")) return;

  // Public static assets — cache-first
  if (url.pathname.startsWith("/icons/") || url.pathname.startsWith("/images/")) {
    event.respondWith(networkFirst(request, event));
    return;
  }

  // HTML pages — network-only with offline fallback. Do not cache app shells:
  // old HTML can reference Next chunks that no longer exist after deploy.
  if (request.headers.get("accept")?.includes("text/html")) {
    event.respondWith(networkOnlyWithOffline(request, event));
    return;
  }

  // Do not persist RSC navigation/prefetch payloads or other dynamic responses.
  // The browser and server own their caching policy.
});

async function networkFirst(request, event) {
  try {
    // Respect the HTTP cache (images ship long-lived Cache-Control headers and
    // versioned query strings) so repeat mobile visits render instantly instead
    // of revalidating every image on every load. Cache Storage remains the
    // offline fallback only.
    const response = await fetch(request);
    // The offline copy is written once per worker; it is only a fallback, so
    // rewriting it on every image hit would just cost disk writes.
    if (response.ok && !offlineCopies.has(request.url)) {
      offlineCopies.add(request.url);
      const copy = response.clone();
      // Persist in the background so image rendering never waits for a full
      // cache write. Quota/private-mode errors must not discard a fresh response.
      event.waitUntil(
        caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(request, copy))
          .catch(() => {})
      );
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached ?? new Response("Offline", { status: 503 });
  }
}

/** Artwork URLs this worker has already stored for offline use. */
const offlineCopies = new Set();

async function networkOnlyWithOffline(request, event) {
  try {
    // A navigation the browser already started (Navigation Preload).
    const preloaded = await event?.preloadResponse;
    if (preloaded) return preloaded;
    return await fetch(request);
  } catch {
    return new Response(OFFLINE_HTML, {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}

// ── Push notifications: show alerts when app is backgrounded/offline ──
self.addEventListener("push", (event) => {
  let payload = {
    title: "VerifyMzansi",
    body: "You have a new update.",
    url: "/dashboard",
    icon: DEFAULT_NOTIFICATION_ICON,
    tag: DEFAULT_NOTIFICATION_TAG,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title:
          typeof parsed?.title === "string" && parsed.title.length > 0
            ? parsed.title
            : payload.title,
        body:
          typeof parsed?.body === "string" && parsed.body.length > 0 ? parsed.body : payload.body,
        url:
          typeof parsed?.url === "string" &&
          parsed.url.startsWith("/") &&
          !parsed.url.startsWith("//")
            ? parsed.url
            : payload.url,
        icon:
          typeof parsed?.icon === "string" && parsed.icon.length > 0 ? parsed.icon : payload.icon,
        tag: typeof parsed?.tag === "string" && parsed.tag.length > 0 ? parsed.tag : payload.tag,
      };
    } catch {
      // Fall back to defaults if the payload isn't valid JSON.
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      tag: payload.tag,
      data: { url: payload.url },
      renotify: true,
    })
  );
});

// ── Notification click: focus/open the target route ───────────────────
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetPath =
    event.notification?.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/dashboard";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const resolved = new URL(targetPath, self.location.origin);
      const safeUrl =
        resolved.origin === self.location.origin
          ? resolved
          : new URL("/dashboard", self.location.origin);
      const targetUrl = safeUrl.href;

      for (const client of clients) {
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(safeUrl.pathname + safeUrl.search + safeUrl.hash);
      }

      return undefined;
    })
  );
});
