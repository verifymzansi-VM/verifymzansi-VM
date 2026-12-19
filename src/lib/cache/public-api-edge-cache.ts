import "server-only";

import { NextResponse } from "next/server";
import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";
import {
  canonicalCacheOrigin,
  defaultWorkerCache,
  syncWorkerWaitUntil,
  type EdgeCacheStore,
  type EdgeWaitUntilFn,
} from "./worker-edge-cache";

export interface PublicApiEdgeCacheOptions {
  cache?: EdgeCacheStore | null;
  waitUntil?: EdgeWaitUntilFn | null;
}

const MAX_EDGE_CACHE_BYTES = 512 * 1024;

function buildPublicApiCacheKey(request: Request): Request | null {
  if (request.method !== "GET") return null;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const sorted = [...url.searchParams.entries()].sort(([aKey, aVal], [bKey, bVal]) =>
    aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)
  );
  const canonicalSearch = new URLSearchParams(sorted).toString();
  const suffix = canonicalSearch ? `?${canonicalSearch}` : "";
  const origin = canonicalCacheOrigin(
    url.origin !== "null" ? url.origin : "https://verifymzansi.com"
  );
  return new Request(`${origin}/__internal/public-api-cache/v1${url.pathname}${suffix}`, {
    method: "GET",
  });
}

/**
 * Wraps a strictly anonymous, public, read-only GET route handler with
 * Cloudflare's `caches.default` edge cache using a canonical zone-origin key.
 *
 * Safety invariants:
 * - Only GET requests outside Playwright test mode use the cache.
 * - Only HTTP 200 responses explicitly marked `Cache-Control: public, ...`
 *   with no `Set-Cookie` header are stored.
 * - Outside Cloudflare Workers (Node, Vitest, local dev), passes through with
 *   zero overhead.
 */
export async function withPublicApiEdgeCache<T extends Response>(
  request: Request,
  produce: () => Promise<T>,
  options: PublicApiEdgeCacheOptions = {}
): Promise<T | NextResponse> {
  if (isPlaywrightTestMode()) return produce();
  const cache = options.cache !== undefined ? options.cache : defaultWorkerCache();
  if (!cache) return produce();

  const cacheKey = buildPublicApiCacheKey(request);
  if (!cacheKey) return produce();

  try {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const headers = new Headers(hit.headers);
      // Restore the route's original Cache-Control so Cloudflare's zone-level
      // default Browser Cache TTL (e.g. 14400s) cannot inflate short browser max-age.
      const originCacheControl = headers.get("x-origin-cache-control");
      if (originCacheControl) {
        headers.set("Cache-Control", originCacheControl);
        headers.delete("x-origin-cache-control");
      }
      headers.set("X-Public-Edge-Cache", "HIT");
      return new NextResponse(hit.body, { status: hit.status, headers });
    }
  } catch {
    // Cache read errors must never break a live response.
  }

  const response = await produce();
  const cacheControl = response.headers.get("cache-control") ?? "";
  if (
    response.status !== 200 ||
    !cacheControl.toLowerCase().startsWith("public,") ||
    response.headers.has("set-cookie")
  ) {
    return response;
  }

  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (contentLength > MAX_EDGE_CACHE_BYTES) {
    return response;
  }

  const storeClone = response.clone();
  const putPromise = (async () => {
    const bytes = await storeClone.arrayBuffer();
    if (bytes.byteLength > MAX_EDGE_CACHE_BYTES) {
      return;
    }
    const storeHeaders = new Headers(storeClone.headers);
    storeHeaders.delete("set-cookie");
    storeHeaders.set("x-origin-cache-control", cacheControl);
    storeHeaders.set("content-length", String(bytes.byteLength));
    const toStore = new Response(bytes, {
      status: storeClone.status,
      headers: storeHeaders,
    });
    await cache.put(cacheKey, toStore);
  })().catch(() => {
    // Cache write errors must never break a live response.
  });
  const waitUntil = options.waitUntil !== undefined ? options.waitUntil : syncWorkerWaitUntil();
  if (waitUntil) waitUntil(putPromise);
  else await putPromise;

  response.headers.set("X-Public-Edge-Cache", "MISS");
  return response;
}
