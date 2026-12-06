/**
 * First 256 KB of a faststart MP4: covers the `moov` metadata header and
 * initial keyframe so swiping to the next video starts from warm edge/network
 * cache without allocating a second hardware video decoder or wasting data.
 */
export const VIDEO_PREFETCH_BYTES = 262_144;

/** Bounded cache of already-warmed video URLs so long swipe sessions stay lean. */
const MAX_PREFETCHED_URLS = 100;
const prefetchedUrls = new Set<string>();

function isPrefetchableUrl(url: string): boolean {
  return (
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    (url.startsWith("/") && !url.startsWith("//"))
  );
}

function rememberPrefetched(url: string): void {
  if (prefetchedUrls.size >= MAX_PREFETCHED_URLS) {
    const oldest = prefetchedUrls.values().next().value;
    if (oldest !== undefined) prefetchedUrls.delete(oldest);
  }
  prefetchedUrls.add(url);
}

/**
 * Warm the Cloudflare edge and browser connection for the start of `url`
 * using a low-priority 256 KB byte-range fetch. Never throws and never
 * allocates a `<video>` decoder.
 */
export async function prefetchVideoStart(
  rawUrl: string | null | undefined,
  signal?: AbortSignal
): Promise<boolean> {
  if (!rawUrl || signal?.aborted) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const url = (rawUrl.split("#")[0] ?? "").trim();
  if (!url || !isPrefetchableUrl(url) || prefetchedUrls.has(url)) return false;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Range: `bytes=0-${VIDEO_PREFETCH_BYTES - 1}` },
      signal,
      // Standard Fetch Priority hint (ignored safely by older browsers).
      ...({ priority: "low" } as RequestInit),
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {
        // Speculative prefetch cleanup: ignoring cancel errors leaves playback unaffected.
      });
      return false;
    }
    // Drain up to the range payload (or cancel cleanly if aborted) so the
    // bytes actually land in cache without holding large buffers.
    await response.arrayBuffer();
    if (!signal?.aborted) rememberPrefetched(url);
    return !signal?.aborted;
  } catch {
    // Speculative prefetch failure (abort, offline, or CORS) is safe to ignore;
    // the active <video> element still fetches normally when swiped into view.
    return false;
  }
}

/** Test helper to clear the bounded prefetch history between tests. */
export function resetVideoPrefetchForTests(): void {
  prefetchedUrls.clear();
}
