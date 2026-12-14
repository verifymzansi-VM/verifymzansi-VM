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

function isIosWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent ?? "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with multi-touch support.
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

/**
 * Warm the Cloudflare edge and browser connection for the start of `url`
 * using a low-priority 256 KB byte-range fetch. Never throws and never
 * allocates a `<video>` decoder. Skips iOS WebKit (AVFoundation does not share
 * the Fetch cache) and cancels non-206 or oversized streams immediately.
 */
export async function prefetchVideoStart(
  rawUrl: string | null | undefined,
  signal?: AbortSignal
): Promise<boolean> {
  if (!rawUrl || signal?.aborted) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  if (isIosWebKit()) return false;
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
    // Strictly require 206 Partial Content: if an intermediary ignores Range
    // and answers 200 OK with a 50 MB MP4, abort immediately instead of
    // draining the whole video into RAM.
    if (response.status !== 206) {
      await response.body?.cancel?.().catch(() => {
        // Speculative prefetch cleanup: ignoring cancel errors leaves playback unaffected.
      });
      return false;
    }
    const reader = response.body?.getReader?.();
    if (reader) {
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value?.byteLength ?? 0;
          if (total > VIDEO_PREFETCH_BYTES) {
            await reader.cancel().catch(() => {
              // Speculative prefetch cleanup: ignoring cancel errors leaves playback unaffected.
            });
            break;
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      await response.arrayBuffer();
    }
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
