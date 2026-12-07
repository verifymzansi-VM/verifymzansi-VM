import "server-only";

/**
 * Short-TTL Cloudflare edge data-tier cache (`caches.default`) for strictly
 * allow-listed, anonymous, read-only `api.*` PostgREST RPC calls.
 *
 * HTML pages carry per-request CSP nonces and CSRF cookies and stay
 * `Cache-Control: private, no-store`; caching the underlying anonymous public
 * RPC JSON inside the Worker PoP cache preserves those HTML headers while
 * shedding repetitive public read traffic across isolates in the same PoP.
 *
 * Safety invariants:
 * - Only explicitly allow-listed public read RPCs are eligible.
 * - Requests carrying any user JWT (`Authorization` bearer !== `apikey`)
 *   bypass the cache completely.
 * - Only HTTP 200 JSON responses <= 512 KiB are cached; errors and timeouts
 *   are never cached.
 * - `null` responses from single-entity existence lookups (`get_public_post`,
 *   `get_public_organisation`) are never cached so newly published records
 *   appear immediately.
 * - Outside Cloudflare Workers (Node, Vitest, local dev), passes straight
 *   through to `innerFetch` with zero overhead.
 */

export const PUBLIC_RPC_CACHE_TTL_SECONDS: Readonly<Record<string, number>> = Object.freeze({
  search_post_cards: 30,
  showroom_feed: 45,
  public_programme_showcases: 60,
  public_organisation_directory: 60,
  get_public_post: 30,
  get_public_organisation: 60,
  public_post_sponsorships: 60,
  public_business_stickers: 60,
  get_public_engagement: 30,
  get_reference_catalogue: 300,
  get_billing_catalogue: 120,
  get_current_posting_terms: 300,
});

const SKIP_NULL_RESULT_RPCS: ReadonlySet<string> = new Set([
  "get_public_post",
  "get_public_organisation",
]);

const RPC_PATH_PATTERN = /^\/rest\/v1\/rpc\/([a-z][a-z0-9_]{0,62})$/;
const MAX_CACHEABLE_REQUEST_BODY_BYTES = 8 * 1024;
const MAX_CACHEABLE_RESPONSE_BYTES = 512 * 1024;

type CacheStore = Pick<Cache, "match" | "put">;
type WaitUntilFn = (promise: Promise<unknown>) => void;

interface PublicRpcCacheOptions {
  cache?: CacheStore | null;
  waitUntil?: WaitUntilFn | null;
}

function defaultWorkerCache(): CacheStore | null {
  if (typeof caches === "undefined") return null;
  const candidate = (caches as unknown as { default?: unknown }).default;
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as CacheStore).match === "function" &&
    typeof (candidate as CacheStore).put === "function"
  ) {
    return candidate as CacheStore;
  }
  return null;
}

function inWorker(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

async function workerWaitUntil(): Promise<WaitUntilFn | null> {
  if (!inWorker()) return null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { ctx } = await getCloudflareContext({ async: true });
    if (ctx && typeof ctx.waitUntil === "function") {
      return (promise) => ctx.waitUntil(promise);
    }
  } catch {
    // Fall back to awaiting cache.put when context is unavailable.
  }
  return null;
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries.map(([k, v]) => [k, canonicalizeJson(v)]));
  }
  return value;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function mergeHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const merged = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => merged.set(key, value));
  }
  return merged;
}

function isAnonymousPublishableRequest(headers: Headers): boolean {
  const apikey = headers.get("apikey")?.trim();
  const authorization = headers.get("authorization")?.trim();
  if (!authorization) return true;
  if (!apikey) return false;
  return authorization === `Bearer ${apikey}`;
}

async function buildCacheKey(
  input: RequestInfo | URL,
  init: RequestInit | undefined
): Promise<{ key: Request; rpcName: string; ttl: number } | null> {
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  const match = RPC_PATH_PATTERN.exec(url.pathname);
  const rpcName = match?.[1];
  if (!rpcName) return null;
  const ttl = PUBLIC_RPC_CACHE_TTL_SECONDS[rpcName];
  if (!ttl) return null;

  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "POST" && method !== "GET") return null;

  const headers = mergeHeaders(input, init);
  if (!isAnonymousPublishableRequest(headers)) return null;

  let canonicalBody = "";
  if (method === "POST") {
    const body = init?.body;
    if (body === undefined || body === null) {
      canonicalBody = "";
    } else if (typeof body === "string") {
      if (new TextEncoder().encode(body).byteLength > MAX_CACHEABLE_REQUEST_BODY_BYTES) {
        return null;
      }
      try {
        canonicalBody = JSON.stringify(canonicalizeJson(JSON.parse(body)));
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  const acceptProfile = headers.get("accept-profile") ?? "";
  const contentProfile = headers.get("content-profile") ?? "";
  const fingerprint = await sha256Hex(
    [
      url.origin,
      url.pathname,
      url.search,
      method,
      acceptProfile,
      contentProfile,
      canonicalBody,
    ].join("\0")
  );

  return {
    key: new Request(
      `https://public-rpc-cache.verifymzansi.internal/v1/${rpcName}/${fingerprint}`,
      {
        method: "GET",
      }
    ),
    rpcName,
    ttl,
  };
}

export function createCachedPublicRpcFetch(
  innerFetch: typeof fetch,
  options: PublicRpcCacheOptions = {}
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const cache = options.cache !== undefined ? options.cache : defaultWorkerCache();
    if (!cache) return innerFetch(input, init);

    const spec = await buildCacheKey(input, init);
    if (!spec) return innerFetch(input, init);

    try {
      const hit = await cache.match(spec.key);
      if (hit) return hit;
    } catch {
      // Cache lookup failures must never break a live read.
    }

    const response = await innerFetch(input, init);
    if (response.status !== 200) return response;

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) return response;

    let text: string;
    try {
      text = await response.clone().text();
    } catch {
      return response;
    }

    if (new TextEncoder().encode(text).byteLength > MAX_CACHEABLE_RESPONSE_BYTES) {
      return response;
    }
    if (SKIP_NULL_RESULT_RPCS.has(spec.rpcName) && text.trim() === "null") {
      return response;
    }

    const toStore = new Response(text, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": `public, max-age=${spec.ttl}`,
      },
    });

    const putPromise = cache.put(spec.key, toStore).catch(() => {
      // Cache write failures must never break a live read.
    });
    const waitUntil = options.waitUntil !== undefined ? options.waitUntil : await workerWaitUntil();
    if (waitUntil) waitUntil(putPromise);
    else await putPromise;

    return response;
  };
}
