/**
 * Client side of the content view counter.
 *
 * Three signals report through this queue:
 * - a page view: a post's own page, the desktop viewer, or Video mode visible in
 *   the foreground for 2 seconds (source "page");
 * - a card play: a video on a showroom, home or list card played for 2 seconds
 *   in a row with at least half of it on screen (source "video");
 * - an engaged watch: 30 s, or 90% of a shorter video (source "video", engaged).
 * A card play is never held back by, and never blocks, a later page view.
 *
 * The server counts one view per browser and post per 24 hours
 * (database update 20261119172135_post_views_and_likes.sql) and is the source
 * of truth; this module only avoids sending what it already sent.
 */

import type { ContentTargetType } from "@/lib/engagement";
import {
  RETRY_AFTER_FAILURE_MS,
  obtainViewerIdentifier,
} from "@/components/engagement/viewer-challenge";

export type ViewSource = "video" | "page";

export interface ContentViewEvent {
  type: ContentTargetType;
  id: string;
  source: ViewSource;
  /** Where the post was seen, e.g. "showroom:home", "grid:market", "detail". */
  surface?: string;
  /** 30 seconds, or 90% of a shorter video: the stricter "engaged" view. */
  engaged?: boolean;
}

/** How long this browser waits before sending the same post again (the
 * server's own window is 24 hours). */
export const VIEW_WINDOW_MS = 30 * 60 * 1000;

const ENDPOINT = "/api/engagement/view";
/** Matches MAX_VIEWS on /api/engagement/view so a batch is never truncated. */
const MAX_BATCH = 3;
const FLUSH_DELAY_MS = 250;

interface Pending {
  event: ContentViewEvent;
  resolve: (counted: boolean) => void;
  /** The marker before this event, restored if sending fails. */
  previous: SentMarker | null;
}

interface SentMarker {
  at: number;
  /** A page view (source "page") was sent in this window. */
  page: boolean;
  /** A card play (source "video") was sent in this window. */
  video: boolean;
  /** An engaged video signal (source "video", engaged: true) was sent. */
  engaged: boolean;
}

let queue: Pending[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;
const memoryMarkers = new Map<string, SentMarker>();

/** A plain video play on a card: a view, but not (yet) an engaged watch. */
function isCardPlay(event: ContentViewEvent) {
  return event.source === "video" && !event.engaged;
}

function markerKey(event: ContentViewEvent) {
  return `vmz:view:${event.type}:${event.id}`;
}

function normalizeMarker(raw: unknown): SentMarker | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.at !== "number" || !Number.isFinite(record.at)) return null;
  // Older builds stored { at, engaged } without distinguishing page views from
  // uncounted card video plays; treat absent `page` as false so poisoned entries
  // heal immediately (the server still dedupes per browser per 24 hours).
  const page = typeof record.page === "boolean" ? record.page : false;
  const video = record.video === true;
  const engaged = Boolean(record.engaged);
  if (!page && !video && !engaged) return null;
  return { at: record.at, page, video, engaged };
}

function readMarker(key: string, now: number): SentMarker | null {
  let marker = memoryMarkers.get(key) ?? null;
  try {
    const stored = localStorage.getItem(key);
    if (stored) marker = normalizeMarker(JSON.parse(stored));
  } catch {
    // Storage can be blocked (private mode); memory still dedupes this page.
  }
  if (!marker || now - marker.at >= VIEW_WINDOW_MS || now < marker.at) {
    return null;
  }
  return marker;
}

function writeStorageMarker(key: string, marker: SentMarker) {
  try {
    localStorage.setItem(key, JSON.stringify(marker));
  } catch {
    // Memory marker is enough for this page.
  }
}

function forgetStorageMarker(key: string, previous: SentMarker | null) {
  if (previous) {
    writeStorageMarker(key, previous);
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing stored.
  }
}

function writeMarker(key: string, marker: SentMarker) {
  memoryMarkers.set(key, marker);
  writeStorageMarker(key, marker);
}

function forgetMarker(key: string, previous: SentMarker | null) {
  if (previous) memoryMarkers.set(key, previous);
  else memoryMarkers.delete(key);
  forgetStorageMarker(key, previous);
}

/**
 * The server did not count these views because the browser has no identifier
 * yet (`needs_challenge`) and the check could not finish. Their stored
 * markers are forgotten, so the next open of the page sends them again; until
 * the check may run again (10 minutes) a memory-only hold keeps this page from
 * sending them on every scroll. A reload starts afresh.
 */
function holdUntilChallengeRetry(batch: Pending[]) {
  const at = Date.now() - (VIEW_WINDOW_MS - RETRY_AFTER_FAILURE_MS);
  for (const pending of batch) {
    const key = markerKey(pending.event);
    forgetMarker(key, pending.previous);
    memoryMarkers.set(key, {
      at,
      page: Boolean(pending.previous?.page || pending.event.source === "page"),
      video: Boolean(pending.previous?.video || isCardPlay(pending.event)),
      engaged: Boolean(pending.previous?.engaged || pending.event.engaged),
    });
  }
}

async function send(batch: Pending[], useBeacon: boolean, again = false): Promise<void> {
  if (batch.length === 0) return;
  const body = JSON.stringify({ events: batch.map((pending) => pending.event) });

  if (useBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    // The page is going away: deliver the views, nobody is left to update.
    // sendBeacon cannot read `needs_challenge`, so restore persistent storage
    // (keeping the in-memory marker when queued): a browser without a cookie
    // can retry on its next visit, while the server's 24h dedup prevents
    // double-counting when the beacon succeeded.
    const sent = navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" }));
    if (sent) {
      for (const pending of batch) {
        forgetStorageMarker(markerKey(pending.event), pending.previous);
        pending.resolve(false);
      }
      return;
    }
  }

  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    });
    if (!response.ok) throw new Error(`View request failed: ${response.status}`);
    const payload = (await response.json().catch(() => null)) as {
      counted?: string[];
      needs_challenge?: boolean;
    } | null;
    // A first visit: the browser has no signed identifier yet. Get one (a
    // Turnstile check) and send the views once more.
    if (payload?.needs_challenge) {
      // Counting a view never shows the "Verify you are human" box.
      if (!again && (await obtainViewerIdentifier({ interactive: false })))
        return send(batch, false, true);
      holdUntilChallengeRetry(batch);
      batch.forEach((pending) => pending.resolve(false));
      return;
    }
    // The server lists each post it counted as a new view once; credit it to
    // the first event for that post so the page number moves by exactly one.
    const counted = new Set(payload?.counted ?? []);
    for (const pending of batch) {
      const wasCounted = counted.delete(pending.event.id);
      pending.resolve(wasCounted);
    }
  } catch {
    // Let a later play or page open retry; never block browsing.
    for (const pending of batch) {
      forgetMarker(markerKey(pending.event), pending.previous);
      pending.resolve(false);
    }
  }
}

function flush(useBeacon = false) {
  if (timer) clearTimeout(timer);
  timer = null;
  while (queue.length > 0) void send(queue.splice(0, MAX_BATCH), useBeacon);
}

/**
 * Queue a page view, card play or engaged watch. Resolves true when the server
 * counted it as a new view, so a page can bump the number it shows. Duplicates
 * inside the 30-minute window, and a card play after that post's page view, are
 * dropped here and resolve false.
 */
export function trackContentView(event: ContentViewEvent): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const key = markerKey(event);
  const now = Date.now();
  const previous = readMarker(key, now);
  const isPage = event.source === "page";
  const cardPlay = isCardPlay(event);
  const alreadySent = isPage
    ? previous?.page
    : cardPlay
      ? previous?.page || previous?.video
      : previous?.engaged;
  if (alreadySent) return Promise.resolve(false);
  writeMarker(key, {
    at: isPage ? now : (previous?.at ?? now),
    page: Boolean(isPage || previous?.page),
    video: Boolean(cardPlay || previous?.video),
    engaged: Boolean(event.engaged || previous?.engaged),
  });

  return new Promise((resolve) => {
    queue.push({ event, resolve, previous });
    if (!listening) {
      listening = true;
      window.addEventListener("pagehide", () => flush(true));
      // Background tabs throttle timers and phones may discard them, so send
      // as soon as the page is hidden instead of waiting for the batch timer.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush(true);
      });
    }
    if (queue.length >= MAX_BATCH) flush();
    else if (!timer) timer = setTimeout(() => flush(), FLUSH_DELAY_MS);
  });
}

/** A page counts as viewed after two continuous seconds visible in the
 * foreground (the full-screen viewers use the same rule via useDwellView). */
const VIEW_DWELL_MS = 2000;

/**
 * Queues `event` once the page has been visible for VIEW_DWELL_MS without a
 * break (a hidden tab restarts the countdown when it is shown again). Calls
 * `onCounted` when the server counted it. Returns a cancel function.
 *
 * When `notifyAfterCancel` is true, cancelling after the 2-second dwell has
 * already fired still invokes `onCounted` when the server replies (used by
 * full-screen viewers whose count map stays mounted across slide swipes).
 */
export function trackContentViewAfterDwell(
  event: ContentViewEvent,
  onCounted?: () => void,
  options?: { notifyAfterCancel?: boolean }
): () => void {
  if (typeof window === "undefined") return () => {};
  let timer: number | null = null;
  let cancelled = false;
  const arm = () => {
    if (timer) window.clearTimeout(timer);
    timer = null;
    if (document.visibilityState !== "visible") return;
    timer = window.setTimeout(() => {
      document.removeEventListener("visibilitychange", arm);
      void trackContentView(event).then((counted) => {
        if (counted && (!cancelled || options?.notifyAfterCancel)) onCounted?.();
      });
    }, VIEW_DWELL_MS);
  };
  arm();
  document.addEventListener("visibilitychange", arm);
  return () => {
    cancelled = true;
    if (timer) window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", arm);
  };
}

/** Test helper: drop queued events and markers. */
export function resetContentViewQueueForTests() {
  if (timer) clearTimeout(timer);
  timer = null;
  queue = [];
  memoryMarkers.clear();
}
