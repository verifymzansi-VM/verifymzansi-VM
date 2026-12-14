import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync("public/sw.js", "utf8");
function worker() {
  const handlers: Record<string, (event: unknown) => void> = {};
  const cache = { put: vi.fn().mockResolvedValue(undefined) };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    match: vi.fn().mockResolvedValue(new Response("old")),
    keys: vi
      .fn()
      .mockResolvedValue([
        "verifymzansi-media-v1",
        "verifymzansi-v5-no-next-static-cache",
        "unrelated-cache",
      ]),
    delete: vi.fn().mockResolvedValue(true),
  };
  const fetch = vi.fn().mockResolvedValue(new Response("fresh"));
  runInNewContext(source, {
    self: {
      location: { origin: "https://verifymzansi.com" },
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        handlers[name] = fn;
      },
      clients: { claim: vi.fn() },
    },
    caches,
    fetch,
    URL,
    Response,
  });
  return { handlers, caches, fetch, cache };
}

describe("service worker freshness and media streaming", () => {
  it.each([
    ["/mzansi-market?_rsc=123", { RSC: "1" }],
    ["/api/media/serve/media/clip.mp4", { Range: "bytes=100-200" }],
    ["/api/media/serve/media/photo.webp", {}],
  ])("leaves %s to native fetch and HTTP cache semantics", (path, headers) => {
    const { handlers, caches } = worker();
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request(`https://verifymzansi.com${path}`, { headers }),
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("serves versioned static artwork via the HTTP cache without forced revalidation", async () => {
    const { handlers, fetch } = worker();
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/images/banner.webp?v=2026"),
      respondWith,
      waitUntil: vi.fn(),
    });
    const response = await respondWith.mock.calls[0][0];
    expect(await response.text()).toBe("fresh");
    // /images/ and /icons/ assets are versioned (?v=...) and carry long-lived
    // Cache-Control headers, so the worker defers freshness to the HTTP cache
    // instead of forcing a revalidation round-trip on every mobile visit.
    expect(fetch).toHaveBeenCalledWith(expect.anything());
    expect(fetch.mock.calls[0][1]).toBeUndefined();
  });

  it("falls back to cache storage for artwork when offline", async () => {
    const { handlers, fetch, caches } = worker();
    fetch.mockRejectedValue(new Error("offline"));
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/images/banner.webp"),
      respondWith,
      waitUntil: vi.fn(),
    });
    const response = await respondWith.mock.calls[0][0];
    expect(await response.text()).toBe("old");
    expect(caches.match).toHaveBeenCalled();
  });

  it("answers a failed page load with the self-contained offline page", async () => {
    const { handlers, fetch, caches } = worker();
    fetch.mockRejectedValue(new Error("offline"));
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/", { headers: { accept: "text/html" } }),
      respondWith,
    });
    const response = await respondWith.mock.calls[0][0];
    const html = await response.text();
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("You're offline");
    expect(html).toContain('href="">Try again');
    // No app scripts: a hydrated /offline route would try to render "/" and hang.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("/_next/");
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("leaves hashed Next.js build files to the browser", () => {
    const { handlers, fetch } = worker();
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/_next/static/chunks/app-123.js"),
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("serves a page from the navigation the browser already started", async () => {
    const { handlers, fetch } = worker();
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/", { headers: { accept: "text/html" } }),
      respondWith,
      preloadResponse: Promise.resolve(new Response("preloaded")),
    });
    expect(await (await respondWith.mock.calls[0][0]).text()).toBe("preloaded");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fetches the page itself when no preload was started", async () => {
    const { handlers, fetch } = worker();
    const respondWith = vi.fn();
    handlers.fetch({
      request: new Request("https://verifymzansi.com/", { headers: { accept: "text/html" } }),
      respondWith,
      preloadResponse: Promise.resolve(undefined),
    });
    expect(await (await respondWith.mock.calls[0][0]).text()).toBe("fresh");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stores each artwork offline copy once per worker", async () => {
    const { handlers, cache } = worker();
    for (let i = 0; i < 3; i += 1) {
      const respondWith = vi.fn();
      const waitUntil = vi.fn();
      handlers.fetch({
        request: new Request("https://verifymzansi.com/images/banner.webp?v=2026"),
        respondWith,
        waitUntil,
      });
      await respondWith.mock.calls[0][0];
      await Promise.all(waitUntil.mock.calls.map(([promise]) => promise));
    }
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("turns on Navigation Preload when the worker activates", async () => {
    const enable = vi.fn().mockResolvedValue(undefined);
    const handlers: Record<string, (event: unknown) => void> = {};
    runInNewContext(source, {
      self: {
        location: { origin: "https://verifymzansi.com" },
        addEventListener: (name: string, fn: (event: unknown) => void) => {
          handlers[name] = fn;
        },
        clients: { claim: vi.fn() },
        registration: { navigationPreload: { enable } },
      },
      caches: { keys: vi.fn().mockResolvedValue([]), delete: vi.fn() },
      fetch: vi.fn(),
      URL,
      Response,
    });
    const waitUntil = vi.fn();
    handlers.activate({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it("removes previous app and media caches without deleting other caches", async () => {
    const { handlers, caches } = worker();
    const waitUntil = vi.fn();
    handlers.activate({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(caches.delete.mock.calls.map(([key]) => key)).toEqual([
      "verifymzansi-media-v1",
      "verifymzansi-v5-no-next-static-cache",
    ]);
  });
});
