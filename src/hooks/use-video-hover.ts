import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./use-reduced-motion";
import { useDataSaver } from "./use-data-saver";
import { useVideoPlaybackManager } from "@/contexts/video-playback-context";
import { OFFSCREEN_VIDEO_RELEASE_MS, releaseVideoElement } from "@/lib/media/video-element";

/**
 * Hook that lazily loads a video on viewport visibility but only plays on hover.
 *
 * - The video `src` is NOT set until the element is ≥ 15 % visible, so pages
 *   with many video cards make **zero** video network requests on initial load.
 * - Video plays on `mouseenter` and pauses + rewinds on `mouseleave`.
 * - Hover claims **exclusive playback priority** in the global playback manager
 *   so only the hovered video plays (other ambient videos are paused).
 * - Respects `prefers-reduced-motion: reduce` and `Save-Data` — auto-play on
 *   hover is skipped for both preferences.
 *
 * @param videoSrc The video URL. Pass `undefined` when the media is not a video.
 * @returns Attach `videoRef` to the `<video>`, `containerRef` to the outer wrapper.
 */
export function useVideoHover(videoSrc?: string) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reducedMotion = useReducedMotion();
  const dataSaver = useDataSaver();
  const autoplayBlocked = reducedMotion || dataSaver;
  const [isHovering, setIsHovering] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const manager = useVideoPlaybackManager();
  const manualPlaybackRef = useRef<"play" | "pause" | null>(null);
  const inViewportRef = useRef(false);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current !== null) {
      clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    return () => {
      clearReleaseTimer();
      releaseVideoElement(el);
    };
  }, [clearReleaseTimer]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
    };
  }, []);

  const togglePlayback = useCallback(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;
    if (el.paused) {
      clearReleaseTimer();
      manualPlaybackRef.current = "play";
      if (el.getAttribute("src") !== videoSrc) el.src = videoSrc;
      manager.requestPriority(el);
    } else {
      manualPlaybackRef.current = "pause";
      el.pause();
      manager.releasePriority(el);
      manager.updateVisibility(el, 0);
    }
  }, [manager, videoSrc, clearReleaseTimer]);

  // Register with manager + lazy-load video src when scrolled into view
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;

    manager.register(el);

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.15) {
          inViewportRef.current = true;
          clearReleaseTimer();
          if (el.getAttribute("src") !== videoSrc) {
            el.src = videoSrc;
          }
        } else {
          inViewportRef.current = false;
          manualPlaybackRef.current = null;
          // Pause when out of viewport regardless of hover state
          el.pause();
          manager.updateVisibility(el, 0);
          clearReleaseTimer();
          releaseTimerRef.current = setTimeout(() => {
            releaseTimerRef.current = null;
            if (!inViewportRef.current && el.paused) {
              releaseVideoElement(el);
            }
          }, OFFSCREEN_VIDEO_RELEASE_MS);
        }
      },
      { threshold: 0.15 }
    );

    observer.observe(el);
    return () => {
      clearReleaseTimer();
      observer.disconnect();
      manager.unregister(el);
    };
  }, [videoSrc, manager, clearReleaseTimer]);

  // Play/pause based on hover — claims priority in the global manager
  const onMouseEnter = useCallback(() => {
    setIsHovering(true);
    const el = videoRef.current;
    if (!el || autoplayBlocked || manualPlaybackRef.current) return;
    if (!videoSrc) return;
    clearReleaseTimer();
    // A pointer can enter before IntersectionObserver delivers its first entry.
    // Load here too so the first hover always starts the preview.
    if (el.getAttribute("src") !== videoSrc) el.src = videoSrc;
    manager.requestPriority(el);
  }, [autoplayBlocked, manager, videoSrc, clearReleaseTimer]);

  const onMouseLeave = useCallback(() => {
    setIsHovering(false);
    const el = videoRef.current;
    if (!el) return;
    if (manualPlaybackRef.current) return;
    el.pause();
    el.currentTime = 0;
    manager.releasePriority(el);
  }, [manager]);

  // Attach hover listeners to the container
  useEffect(() => {
    // The media-wide navigation link is a sibling of the player. Observe their
    // shared frame so moving over that link still starts the hover preview.
    const container = containerRef.current?.closest("[data-card-variant]") ?? containerRef.current;
    if (!container) return;

    container.addEventListener("mouseenter", onMouseEnter);
    container.addEventListener("mouseleave", onMouseLeave);
    return () => {
      container.removeEventListener("mouseenter", onMouseEnter);
      container.removeEventListener("mouseleave", onMouseLeave);
    };
  }, [onMouseEnter, onMouseLeave]);

  return {
    videoRef,
    containerRef,
    reducedMotion: autoplayBlocked,
    isHovering,
    isPlaying,
    togglePlayback,
  };
}
