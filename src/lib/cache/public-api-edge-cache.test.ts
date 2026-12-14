/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { withPublicApiEdgeCache } from "./public-api-edge-cache";

function memoryCache() {
  const entries = new Map<string, Response>();
  const match = vi.fn(async (request: RequestInfo | URL) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const hit = entries.get(key);
    return hit ? hit.clone() : undefined;
  });
  const put = vi.fn(async (request: RequestInfo | URL, response: Response) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    entries.set(key, response.clone());
  });
  return { cache: { match, put }, match, put };
}

describe("withPublicApiEdgeCache", () => {
  it("caches public 200 responses under canonical sorted query keys", async () => {
    const { cache, put } = memoryCache();
    const produce = vi.fn(async () =>
      NextResponse.json(
        { items: [1] },
        { headers: { "Cache-Control": "public, max-age=15, s-maxage=30" } }
      )
    );

    const first = await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings?limit=24&page=1"),
      produce,
      { cache, waitUntil: null }
    );
    const second = await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings?page=1&limit=24"),
      produce,
      { cache, waitUntil: null }
    );

    expect(produce).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(first.headers.get("X-Public-Edge-Cache")).toBe("MISS");
    expect(second.headers.get("X-Public-Edge-Cache")).toBe("HIT");
    expect(await second.json()).toEqual({ items: [1] });
    expect((put.mock.calls[0]![0] as Request).url).toBe(
      "https://verifymzansi.com/__internal/public-api-cache/v1/api/listings?limit=24&page=1"
    );
  });

  it("restores the route's original Cache-Control even if caches.default inflates max-age", async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (req: RequestInfo | URL) => {
        const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
        const hit = store.get(key);
        if (!hit) return undefined;
        // Simulate Cloudflare zone default Browser Cache TTL (14400s) rewriting Cache-Control.
        const inflatedHeaders = new Headers(hit.headers);
        inflatedHeaders.set("Cache-Control", "public, max-age=14400, s-maxage=30");
        return new Response(hit.clone().body, { status: hit.status, headers: inflatedHeaders });
      }),
      put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
        const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
        store.set(key, res.clone());
      }),
    };

    const req = new Request("https://verifymzansi.com/api/listings?limit=4");
    const produce = async () =>
      NextResponse.json(
        { ok: true },
        {
          headers: {
            "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
          },
        }
      );

    await withPublicApiEdgeCache(req, produce, { cache, waitUntil: null });
    const hit = await withPublicApiEdgeCache(req, produce, { cache, waitUntil: null });

    expect(hit.headers.get("X-Public-Edge-Cache")).toBe("HIT");
    expect(hit.headers.get("Cache-Control")).toBe(
      "public, max-age=15, s-maxage=30, stale-while-revalidate=60"
    );
    expect(hit.headers.has("X-Origin-Cache-Control")).toBe(false);
  });

  it("never caches non-public, error, or Set-Cookie responses", async () => {
    const { cache, put } = memoryCache();

    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () =>
        NextResponse.json(
          { error: "fail" },
          { status: 503, headers: { "Cache-Control": "public, max-age=30" } }
        ),
      { cache, waitUntil: null }
    );
    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () =>
        NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } }),
      { cache, waitUntil: null }
    );
    const withCookie = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "public, max-age=30" } }
    );
    withCookie.cookies.set("session", "abc");
    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () => withCookie,
      { cache, waitUntil: null }
    );

    expect(put).not.toHaveBeenCalled();
  });
});
