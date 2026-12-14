import { decodeRef, encodeRef } from "@/lib/feed/refs";
import type { FeedRef, FeedSlide } from "@/lib/feed/types";

/**
 * Public slides for up to four posts (both viewers). A post the server leaves
 * out, or returns as null, is no longer public and comes back as null.
 */
export async function fetchSlides(
  batch: FeedRef[],
  signal: AbortSignal
): Promise<Map<string, FeedSlide | null>> {
  const response = await fetch(
    `/api/feed/slides?refs=${encodeURIComponent(batch.map(encodeRef).join(","))}`,
    { cache: "no-store", signal, credentials: "same-origin" }
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = (await response.json()) as { slides: { ref: string; slide: FeedSlide | null }[] };
  const loaded = new Map<string, FeedSlide | null>();
  for (const entry of payload.slides) {
    const ref = decodeRef(entry.ref.replace(":", "."));
    if (ref) loaded.set(ref.id, entry.slide);
  }
  for (const ref of batch) if (!loaded.has(ref.id)) loaded.set(ref.id, null);
  return loaded;
}

/** Cap in-memory slide payloads so long vertical swipe sessions stay bounded in RAM. */
const MAX_CACHED_SLIDES = 80;
/** Cap lightweight per-post UI maps (`mediaByPost`, `viewCounts`) in viewers. */
const MAX_BOUNDED_RECORD_ENTRIES = 100;

/** Add newly loaded slides without replacing ones already shown, keeping non-null payloads bounded. */
export function mergeSlides(
  current: Map<string, FeedSlide | null>,
  loaded: Map<string, FeedSlide | null>,
  accept: (slide: FeedSlide | null) => FeedSlide | null = (slide) => slide
) {
  const next = new Map(current);
  for (const [id, slide] of loaded) if (!next.has(id)) next.set(id, accept(slide));
  // Preserve `null` tombstones (tiny markers keeping deleted posts hidden) and
  // evict only oldest hydrated slide payloads once past MAX_CACHED_SLIDES.
  let hydratedCount = 0;
  for (const value of next.values()) {
    if (value !== null) hydratedCount += 1;
  }
  if (hydratedCount > MAX_CACHED_SLIDES) {
    for (const [id, value] of next) {
      if (hydratedCount <= MAX_CACHED_SLIDES) break;
      if (value !== null && !loaded.has(id)) {
        next.delete(id);
        hydratedCount -= 1;
      }
    }
  }
  return next;
}

/** Updates a plain string-keyed record while evicting oldest keys once past `maxEntries`. */
export function setBoundedRecord<T>(
  current: Record<string, T>,
  key: string,
  value: T,
  maxEntries = MAX_BOUNDED_RECORD_ENTRIES
): Record<string, T> {
  const next = { ...current, [key]: value };
  const keys = Object.keys(next);
  if (keys.length <= maxEntries) return next;
  const trimmed: Record<string, T> = {};
  for (const k of keys.slice(keys.length - maxEntries)) {
    trimmed[k] = next[k];
  }
  return trimmed;
}

export function withoutRefs(current: Set<string>, batch: FeedRef[]) {
  const next = new Set(current);
  batch.forEach((ref) => next.delete(ref.id));
  return next;
}
