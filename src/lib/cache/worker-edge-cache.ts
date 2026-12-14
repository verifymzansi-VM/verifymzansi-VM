export type EdgeCacheStore = Pick<Cache, "match" | "put">;
export type EdgeWaitUntilFn = (promise: Promise<unknown>) => void;

export function defaultWorkerCache(): EdgeCacheStore | null {
  if (typeof caches === "undefined") return null;
  const candidate = (caches as unknown as { default?: unknown }).default;
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as EdgeCacheStore).match === "function" &&
    typeof (candidate as EdgeCacheStore).put === "function"
  ) {
    return candidate as EdgeCacheStore;
  }
  return null;
}

export function syncWorkerWaitUntil(): EdgeWaitUntilFn | null {
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") {
    return null;
  }
  const cfContext = (globalThis as Record<PropertyKey, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { ctx?: { waitUntil?: (promise: Promise<unknown>) => void } } | undefined;
  const ctx = cfContext?.ctx;
  if (ctx && typeof ctx.waitUntil === "function") {
    return (promise) => ctx.waitUntil!(promise);
  }
  return null;
}

export function canonicalCacheOrigin(fallbackOrigin = "https://verifymzansi.com"): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Fall back to provided origin below.
    }
  }
  return fallbackOrigin;
}
