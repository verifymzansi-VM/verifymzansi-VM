"use client";

import { useEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import type { ContentTargetType } from "@/lib/engagement";
import { trackContentView, VIEW_WINDOW_MS } from "@/lib/views/content-views";

/** At least half the player must be visible on screen for watched time to count. */
const VIEW_MIN_VISIBLE_RATIO = 0.5;
/** A card play is a view after 2 seconds in a row (MRC/IAB video standard). */
const VIEW_CONTINUOUS_SECONDS = 2;
/** A video shorter than that counts once 97% of it has played. */
const SHORT_VIDEO_SHARE = 0.97;
/** Engaged view: 30 seconds, or 90% of a shorter video. */
const ENGAGED_SECONDS = 30;
const ENGAGED_SHARE = 0.9;

/** Shared IntersectionObserver across all VideoViewTracker instances to avoid per-card observers. */
let sharedVisibilityObserver: IntersectionObserver | null = null;
const sharedVisibilitySubscribers = new Map<Element, Set<(ratio: number) => void>>();

function subscribeVideoVisibility(
  video: HTMLVideoElement,
  onRatio: (ratio: number) => void
): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  if (!sharedVisibilityObserver) {
    sharedVisibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const listeners = sharedVisibilitySubscribers.get(entry.target);
          if (!listeners) continue;
          const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
          for (const listener of listeners) listener(ratio);
        }
      },
      { threshold: [0, 0.25, VIEW_MIN_VISIBLE_RATIO, 0.75, 1] }
    );
  }
  let listeners = sharedVisibilitySubscribers.get(video);
  if (!listeners) {
    listeners = new Set();
    sharedVisibilitySubscribers.set(video, listeners);
    sharedVisibilityObserver.observe(video);
  }
  listeners.add(onRatio);

  return () => {
    const current = sharedVisibilitySubscribers.get(video);
    if (!current) return;
    current.delete(onRatio);
    if (current.size === 0) {
      sharedVisibilitySubscribers.delete(video);
      sharedVisibilityObserver?.unobserve(video);
    }
    if (sharedVisibilitySubscribers.size === 0 && sharedVisibilityObserver) {
      sharedVisibilityObserver.disconnect();
      sharedVisibilityObserver = null;
    }
  };
}

/** Public content links also identify cards shared by the showroom and feeds. */
function targetFromHref(href?: string) {
  const match = href?.match(
    /^\/(listing|mzansi-business|tourism-events)\/([0-9a-f-]{36})(?:[/?#]|$)/i
  );
  if (!match) return null;
  const types: Record<string, ContentTargetType> = {
    listing: "listing",
    "mzansi-business": "business",
    "tourism-events": "promotion",
  };
  return { targetType: types[match[1].toLowerCase()], targetId: match[2] };
}

/** Where a card without an explicit surface was seen, from the page it is on. */
function surfaceFromPath(pathname: string): string {
  if (pathname === "/") return "home";
  if (/^\/(listing|mzansi-business|tourism-events)\/[0-9a-f-]{36}/i.test(pathname)) return "detail";
  const section = pathname.split("/").filter(Boolean)[0] ?? "other";
  return `page:${section.replace(/[^a-z0-9_-]/gi, "").slice(0, 30) || "other"}`;
}

interface PlaybackState {
  /** Wall-clock and media time of the last sample. */
  wall: number;
  time: number;
  /** Seconds of uninterrupted playback on screen. */
  continuous: number;
  /** Seconds watched in total on this element while visible on screen. */
  watched: number;
  viewSent: boolean;
  engagedSent: boolean;
  /** When this element's first signal was sent; resets after VIEW_WINDOW_MS. */
  sentAt: number;
}

/**
 * Tracks engaged video views (30 s watched, or 90% of a shorter video) for
 * the owner's Performance page. With `countPlays` (video cards), 2 seconds in a
 * row with half the video on screen also counts as a view. Post pages and
 * full-screen viewers leave it off: they already count a view after a 2-second
 * dwell (useTrackContentView / useDwellView). Pass `targetType` whenever the
 * link is ambiguous: /tourism-events/<id> opens tourism businesses as well as
 * events, so it cannot be inferred from the link alone.
 */
export function VideoViewTracker({
  children,
  href,
  targetId,
  targetType,
  surface,
  enabled = true,
  countPlays = false,
}: {
  children: ReactNode;
  href?: string;
  targetId?: string;
  targetType?: ContentTargetType;
  surface?: string;
  enabled?: boolean;
  countPlays?: boolean;
}) {
  const inferred = targetFromHref(href);
  const id = targetId ?? inferred?.targetId;
  const type = targetType ?? inferred?.targetType;
  const states = useRef(new WeakMap<HTMLVideoElement, PlaybackState>());
  const visibility = useRef(new WeakMap<HTMLVideoElement, number>());
  const cleanups = useRef(new Map<HTMLVideoElement, () => void>());

  const observe = (video: HTMLVideoElement) => {
    if (cleanups.current.has(video) || typeof IntersectionObserver === "undefined") return;
    const unsubscribe = subscribeVideoVisibility(video, (ratio) => {
      visibility.current.set(video, ratio);
    });
    cleanups.current.set(video, unsubscribe);
  };

  const isOnScreen = (video: HTMLVideoElement) => {
    // Without IntersectionObserver support we cannot measure, so trust playback.
    if (typeof IntersectionObserver === "undefined") return true;
    const ratio = visibility.current.get(video);
    return ratio === undefined || ratio >= VIEW_MIN_VISIBLE_RATIO;
  };

  const report = (engaged: boolean) => {
    if (!id || !type) return;
    void trackContentView({
      type,
      id,
      source: "video",
      surface: surface ?? surfaceFromPath(window.location.pathname),
      ...(engaged ? { engaged: true } : {}),
    });
  };

  const sample = (video: HTMLVideoElement, accumulate: boolean) => {
    if (!enabled || !id || !type) return;
    const now = Date.now();
    const previous = states.current.get(video);
    const state: PlaybackState = previous ?? {
      wall: now,
      time: video.currentTime,
      continuous: 0,
      watched: 0,
      viewSent: false,
      engagedSent: false,
      sentAt: 0,
    };
    if ((state.viewSent || state.engagedSent) && now - state.sentAt >= VIEW_WINDOW_MS) {
      state.viewSent = false;
      state.engagedSent = false;
      state.continuous = 0;
      state.watched = 0;
    }
    const elapsed = previous ? (now - previous.wall) / 1000 : 0;
    const progress = previous ? (video.currentTime - previous.time) / (video.playbackRate || 1) : 0;
    state.wall = now;
    state.time = video.currentTime;
    states.current.set(video, state);

    const counts =
      accumulate &&
      previous !== undefined &&
      document.visibilityState !== "hidden" &&
      !video.seeking &&
      isOnScreen(video) &&
      elapsed > 0 &&
      elapsed <= 5 &&
      progress > 0 &&
      progress <= elapsed + 0.5;

    if (!counts) {
      // Off screen, a hidden tab or a jump: the 2 seconds in a row start again.
      if (accumulate) state.continuous = 0;
      return;
    }

    const credited = Math.min(elapsed, progress);
    state.continuous += credited;
    state.watched += credited;

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const engagedThreshold =
      duration !== null ? Math.min(ENGAGED_SECONDS, duration * ENGAGED_SHARE) : ENGAGED_SECONDS;

    const viewThreshold =
      duration !== null && duration < VIEW_CONTINUOUS_SECONDS
        ? duration * SHORT_VIDEO_SHARE
        : VIEW_CONTINUOUS_SECONDS;

    if (countPlays && !state.viewSent && state.continuous >= viewThreshold) {
      state.viewSent = true;
      state.sentAt = now;
      report(false);
    }
    if (!state.engagedSent && state.watched >= engagedThreshold) {
      state.engagedSent = true;
      state.sentAt = now;
      report(true);
    }
  };

  const resetSampleCursor = (video: HTMLVideoElement) => {
    const state = states.current.get(video);
    if (!state) return;
    // A pause, stall, seek or replay starts the 2 seconds in a row again.
    state.continuous = 0;
    state.wall = Date.now();
    state.time = video.currentTime;
  };

  const handleResetSampleCursor = (event: SyntheticEvent<HTMLSpanElement>) => {
    if (event.target instanceof HTMLVideoElement) resetSampleCursor(event.target);
  };

  useEffect(() => {
    const current = cleanups.current;
    const resetAll = () => {
      states.current = new WeakMap();
    };
    document.addEventListener("visibilitychange", resetAll);
    return () => {
      document.removeEventListener("visibilitychange", resetAll);
      current.forEach((unsubscribe) => unsubscribe());
      current.clear();
    };
  }, []);

  return (
    <span
      className="contents"
      onPlayingCapture={(event) => {
        if (!(event.target instanceof HTMLVideoElement)) return;
        observe(event.target);
        if (!states.current.has(event.target)) sample(event.target, false);
        else resetSampleCursor(event.target);
      }}
      onTimeUpdateCapture={(event) => {
        if (event.target instanceof HTMLVideoElement && !event.target.paused)
          sample(event.target, true);
      }}
      onSeekingCapture={handleResetSampleCursor}
      onWaitingCapture={handleResetSampleCursor}
      onPauseCapture={handleResetSampleCursor}
      onEndedCapture={(event) => {
        if (!(event.target instanceof HTMLVideoElement)) return;
        const video = event.target;
        sample(video, true);
        // Reset playback cursor for a replay while keeping engagedSent inside VIEW_WINDOW_MS.
        resetSampleCursor(video);
      }}
    >
      {children}
    </span>
  );
}
