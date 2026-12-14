import { useEffect, useRef } from "react";
import { useReducedMotion } from "./use-reduced-motion";
import { useDataSaver } from "./use-data-saver";
import { useVideoPlaybackManager } from "@/contexts/video-playback-context";
import { useAutoplayPolicy } from "@/contexts/autoplay-policy-context";
import { offscreenVideoReleaseMs, releaseVideoElement } from "@/lib/media/video-element";

/**
 * Hook that lazily loads and plays a video only when it scrolls into view.
 *
 * - The video `src` is NOT set until the element is ≥ 15 % visible, so pages
 *   with many video cards make **zero** video network requests on initial load.
 * - Playback is **managed globally** — only the most-visible video plays at any
 *   given time (Facebook / YouTube-style single-video autoplay).
 * - Respects `prefers-reduced-motion: reduce`, `Save-Data`, and the page-level
 *   autoplay policy (`useAutoplayPolicy`, e.g. autoplay disabled on mobile) —
 *   the video `src` is still lazy-loaded (so poster-frame extraction works),
 *   but auto-play is skipped and the card shows a manual play affordance instead.
 *
 * @param videoSrc  The video URL. Pass `undefined` when the media is not a video.
 * @param shouldAutoplay When false, the video still lazy-loads but will not auto-play.
 * @returns `{ videoRef, autoplayBlocked }` — attach `videoRef` to the `<video>` element.
 *   `autoplayBlocked` is true when the user prefers reduced motion or data saving.
 */
export function useVideoVisibility(
  videoSrc?: string,
  shouldAutoplay = true,
  manualPlayback = false
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reducedMotion = useReducedMotion();
  const dataSaver = useDataSaver();
  const { disableAutoplay } = useAutoplayPolicy();
  const autoplayBlocked = reducedMotion || dataSaver || disableAutoplay;
  const manager = useVideoPlaybackManager();
  const autoplayAllowedRef = useRef(shouldAutoplay && (!autoplayBlocked || manualPlayback));
  const visibilityRef = useRef(0);
  const videoSrcRef = useRef(videoSrc);

  useEffect(() => {
    videoSrcRef.current = videoSrc;
  }, [videoSrc]);

  useEffect(() => {
    const allowed = shouldAutoplay && (!autoplayBlocked || manualPlayback);
    const wasAllowed = autoplayAllowedRef.current;
    autoplayAllowedRef.current = allowed;
    const el = videoRef.current;
    if (!el) return;
    if (!allowed) {
      // Only pause/report on the allowed → blocked transition. Ambient cards
      // rerender when unrelated state changes (play state, mute, aspect
      // ratio); pausing unconditionally here would fight a manual play click
      // and restart the arbitration loop.
      if (wasAllowed || !el.paused) {
        if (!el.paused) el.pause();
        manager.updateVisibility(el, 0);
      }
    } else {
      if (visibilityRef.current > 0 && videoSrcRef.current) {
        if (el.getAttribute("src") !== videoSrcRef.current) {
          el.src = videoSrcRef.current;
        }
      }
      manager.updateVisibility(el, visibilityRef.current);
    }
  }, [shouldAutoplay, autoplayBlocked, manualPlayback, manager]);

  useEffect(() => {
    const el = videoRef.current;
    return () => {
      releaseVideoElement(el);
    };
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;

    manager.register(el);
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const clearReleaseTimer = () => {
      if (releaseTimer !== null) {
        clearTimeout(releaseTimer);
        releaseTimer = null;
      }
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        visibilityRef.current = entry.isIntersecting ? entry.intersectionRatio : 0;
        if (entry.isIntersecting) {
          clearReleaseTimer();
          if (autoplayAllowedRef.current) {
            // Only assign src when playback is actually permitted; avoids opening
            // network connections & mobile hardware decoders on autoplay-blocked feeds.
            if (el.getAttribute("src") !== videoSrc) {
              el.src = videoSrc;
            }
            // Report visibility to the global manager — it decides which video plays
            manager.updateVisibility(el, entry.intersectionRatio);
          } else {
            el.pause();
            manager.updateVisibility(el, 0);
          }
        } else {
          el.pause();
          manager.updateVisibility(el, 0);
          clearReleaseTimer();
          releaseTimer = setTimeout(() => {
            releaseTimer = null;
            if (visibilityRef.current === 0 && el.paused) {
              releaseVideoElement(el);
            }
          }, offscreenVideoReleaseMs());
        }
      },
      { threshold: [0, 0.15, 0.5, 0.75, 1] }
    );

    observer.observe(el);
    return () => {
      clearReleaseTimer();
      observer.disconnect();
      manager.unregister(el);
    };
  }, [videoSrc, manager]);

  return { videoRef, reducedMotion: autoplayBlocked, autoplayBlocked };
}
