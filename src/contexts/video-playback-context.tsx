"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { useVideoMuteStore } from "@/stores/video-mute-store";

/**
 * Global video playback manager — ensures only **one** video plays at a time,
 * similar to how Facebook / YouTube feeds work.
 *
 * Each video reports its intersection ratio. The manager picks the most-visible
 * video and plays it, pausing all others. Hover interactions can temporarily
 * claim priority via `requestPriority` / `releasePriority`.
 */

interface VideoPlaybackManager {
  /** Register a video element for managed playback. */
  register(el: HTMLVideoElement): void;
  /** Unregister a video element (cleanup). */
  unregister(el: HTMLVideoElement): void;
  /** Report updated intersection visibility for a video. */
  updateVisibility(el: HTMLVideoElement, ratio: number): void;
  /** Claim exclusive playback priority (e.g. on hover). */
  requestPriority(el: HTMLVideoElement): void;
  /** Release exclusive playback priority. */
  releasePriority(el: HTMLVideoElement): void;
  /** Claim exclusive playback — pauses ALL managed videos and blocks arbitration (e.g. lightbox). */
  claimExclusive(id: string): void;
  /** Release exclusive claim — re-enables arbitration. */
  releaseExclusive(id: string): void;
}

const noopVideoPlaybackManager: VideoPlaybackManager = {
  register() {},
  unregister() {},
  updateVisibility() {},
  requestPriority() {},
  releasePriority() {},
  claimExclusive() {},
  releaseExclusive() {},
};

const VideoPlaybackContext = createContext<VideoPlaybackManager>(noopVideoPlaybackManager);

export function useVideoPlaybackManager(): VideoPlaybackManager {
  return useContext(VideoPlaybackContext);
}

export function VideoPlaybackProvider({ children }: { children: React.ReactNode }) {
  // Map of registered videos → their current intersection ratio
  const videosRef = useRef(new Map<HTMLVideoElement, number>());
  // Element currently holding exclusive priority (hover)
  const priorityRef = useRef<HTMLVideoElement | null>(null);
  // Currently playing element
  const activeRef = useRef<HTMLVideoElement | null>(null);
  // Debounce timer for arbitration
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposedRef = useRef(false);
  // Active exclusive lock holder (e.g. lightbox/modal)
  const exclusiveRef = useRef<string | null>(null);
  // Play-event listeners keyed per element (for cleanup in unregister)
  const playListenersRef = useRef(new Map<HTMLVideoElement, () => void>());
  // One-shot override: when a video starts playing externally (click, component toggle),
  // the next arbitration should honour that choice before falling back to visibility.
  const playInitiatedRef = useRef<HTMLVideoElement | null>(null);

  const arbitrate = useCallback(() => {
    // If exclusive lock is held, do not arbitrate — videos stay paused
    if (disposedRef.current || exclusiveRef.current || document.hidden) return;

    const videos = videosRef.current;
    const priority = priorityRef.current;

    // Consume one-shot play-initiated override (cleared every arbitration)
    const playTarget = playInitiatedRef.current;
    playInitiatedRef.current = null;

    // If a priority element exists and is registered, it wins
    let winner: HTMLVideoElement | null = null;

    if (playTarget && videos.has(playTarget)) {
      winner = playTarget;
    } else if (priority && videos.has(priority)) {
      winner = priority;
    } else {
      // Pick the video with the highest intersection ratio
      let bestRatio = 0;
      for (const [el, ratio] of videos) {
        if (ratio > bestRatio) {
          bestRatio = ratio;
          winner = el;
        }
      }
      // Require minimum 25% visibility
      if (bestRatio < 0.25) {
        winner = null;
      }
    }

    // If the winner hasn't changed, nothing to do
    if (winner === activeRef.current) return;

    // Pause the previous active video
    if (activeRef.current && activeRef.current !== winner) {
      activeRef.current.pause();
    }

    activeRef.current = winner;

    // Play the winner
    if (winner && winner.paused && winner.src) {
      const target = winner;
      const isNotAllowed = (error: unknown) =>
        error instanceof DOMException && error.name === "NotAllowedError";
      const playWithMuteFallback = () =>
        target.play().catch((error: unknown) => {
          // Returning mobile visitors who previously unmuted can hit autoplay
          // NotAllowedError on iOS Safari / Android Chrome. Mute and retry so
          // autoplay keeps working instead of stalling silently.
          if (isNotAllowed(error) && !target.muted) {
            target.muted = true;
            useVideoMuteStore.getState().setMuted(true);
            return target.play().catch(() => {
              // Still blocked by browser policy: not playing, so a later
              // visibility change may try this video again.
              if (activeRef.current === target && target.paused) activeRef.current = null;
            });
          }
          if (isNotAllowed(error)) {
            if (activeRef.current === target && target.paused) activeRef.current = null;
            return;
          }
          // Video src may have just been assigned (deferred load) and the
          // browser hasn't buffered enough data yet. Retry once on canplay,
          // but only if this element is still the active winner when the
          // event fires (another arbitration may have elected a new winner).
          if (target.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
            target.addEventListener(
              "canplay",
              () => {
                if (
                  activeRef.current === target &&
                  videosRef.current.has(target) &&
                  (priorityRef.current === target ||
                    (videosRef.current.get(target) ?? 0) >= 0.25) &&
                  !exclusiveRef.current &&
                  !document.hidden
                ) {
                  target.play().catch((retryError: unknown) => {
                    if (isNotAllowed(retryError) && !target.muted) {
                      target.muted = true;
                      useVideoMuteStore.getState().setMuted(true);
                      target.play().catch(() => {
                        /* autoplay policy */
                      });
                    }
                  });
                }
              },
              { once: true }
            );
          }
        });
      void playWithMuteFallback();
    }

    // Pause all non-winners that are still playing
    for (const [el] of videos) {
      if (el !== winner && !el.paused) {
        el.pause();
      }
    }
  }, []);

  const scheduleArbitration = useCallback(() => {
    if (disposedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(arbitrate, 80);
  }, [arbitrate]);

  const register = useCallback((el: HTMLVideoElement) => {
    if (videosRef.current.has(el)) return;
    videosRef.current.set(el, 0);

    // Enforce singleton: when any registered video starts playing
    // outside of arbitration (e.g. manual click, component toggle),
    // immediately pause all other registered videos.
    //
    // Wrapped in queueMicrotask so the handler never runs synchronously
    // inside a React render cycle — iOS Safari fires the play event
    // earlier than other browsers during IntersectionObserver callbacks,
    // which can trigger state mutations during render and crash the app.
    const onPlay = () => {
      queueMicrotask(() => {
        if (!videosRef.current.has(el) || el.paused) return;
        if (exclusiveRef.current || document.hidden) {
          // Exclusive lock held — nothing should play
          el.pause();
          return;
        }
        if (activeRef.current !== el) {
          // Cancel pending debounced arbitration so it doesn't immediately
          // override this external play.  The next visibility/priority change
          // will re-schedule arbitration naturally.
          if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          // Set one-shot override so the next arbitration respects this play.
          playInitiatedRef.current = el;
          for (const [other] of videosRef.current) {
            if (other !== el && !other.paused) {
              other.pause();
            }
          }
          activeRef.current = el;
        }
      });
    };
    el.addEventListener("play", onPlay);
    playListenersRef.current.set(el, onPlay);
  }, []);

  const unregister = useCallback(
    (el: HTMLVideoElement) => {
      videosRef.current.delete(el);
      if (playInitiatedRef.current === el) playInitiatedRef.current = null;
      const onPlay = playListenersRef.current.get(el);
      if (onPlay) {
        el.removeEventListener("play", onPlay);
        playListenersRef.current.delete(el);
      }
      el.pause();
      if (activeRef.current === el) {
        activeRef.current = null;
      }
      if (priorityRef.current === el) {
        priorityRef.current = null;
      }
      scheduleArbitration();
    },
    [scheduleArbitration]
  );

  const updateVisibility = useCallback(
    (el: HTMLVideoElement, ratio: number) => {
      if (!videosRef.current.has(el)) return;
      videosRef.current.set(el, ratio);
      if (ratio === 0) {
        if (priorityRef.current === el) priorityRef.current = null;
        if (playInitiatedRef.current === el) playInitiatedRef.current = null;
      }
      scheduleArbitration();
    },
    [scheduleArbitration]
  );

  const requestPriority = useCallback(
    (el: HTMLVideoElement) => {
      playInitiatedRef.current = null;
      if (activeRef.current === el && el.paused) activeRef.current = null;
      priorityRef.current = el;
      // Arbitrate immediately for responsive hover feedback
      arbitrate();
    },
    [arbitrate]
  );

  const releasePriority = useCallback(
    (el: HTMLVideoElement) => {
      if (priorityRef.current === el) {
        priorityRef.current = null;
      }
      scheduleArbitration();
    },
    [scheduleArbitration]
  );

  const claimExclusive = useCallback((id: string) => {
    exclusiveRef.current = id;
    // Cancel any pending arbitration
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // Immediately pause all managed videos
    for (const [el] of videosRef.current) {
      if (!el.paused) el.pause();
    }
    activeRef.current = null;
  }, []);

  const releaseExclusive = useCallback(
    (id: string) => {
      if (exclusiveRef.current === id) {
        exclusiveRef.current = null;
        scheduleArbitration();
      }
    },
    [scheduleArbitration]
  );

  useEffect(() => {
    disposedRef.current = false;
    // Resume scheduling after React's Strict Mode effect cleanup/re-setup.
    if (videosRef.current.size > 0) scheduleArbitration();
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (timerRef.current) clearTimeout(timerRef.current);
        activeRef.current = null;
        playInitiatedRef.current = null;
        for (const el of videosRef.current.keys()) el.pause();
      } else {
        scheduleArbitration();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      // Parent cleanup runs before child unregister/release callbacks. Prevent
      // those callbacks from creating a new timer after this one is cancelled.
      disposedRef.current = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [scheduleArbitration]);

  const manager = useMemo<VideoPlaybackManager>(
    () => ({
      register,
      unregister,
      updateVisibility,
      requestPriority,
      releasePriority,
      claimExclusive,
      releaseExclusive,
    }),
    [
      register,
      unregister,
      updateVisibility,
      requestPriority,
      releasePriority,
      claimExclusive,
      releaseExclusive,
    ]
  );

  return <VideoPlaybackContext.Provider value={manager}>{children}</VideoPlaybackContext.Provider>;
}
