import { useCallback, useEffect, useRef } from "react";
import { useReducedMotion } from "./use-reduced-motion";
import { useDataSaver } from "./use-data-saver";
import { useVideoPlaybackManager } from "@/contexts/video-playback-context";
import { useAutoplayPolicy } from "@/contexts/autoplay-policy-context";
import { useVideoAutoplayStore } from "@/stores/video-autoplay-store";
import { useVideoPlaying } from "./use-video-playing";
import { offscreenVideoReleaseMs, releaseVideoElement } from "@/lib/media/video-element";

/** Share of a card that must be on screen before it plays by itself. */
const AUTOPLAY_MIN_RATIO = 0.5;
/** Below this share a running video stops. */
const PLAYING_MIN_RATIO = 0.25;

/**
 * Hook for the play button on touch-screen video cards.
 *
 * - A tap on the card opens the post; the round play button plays the video
 *   inline. Until the visitor presses play, cards never start by themselves
 *   and set no video `src` (no mobile data spent). The choice is remembered
 *   (shared with the showroom), so a later visit keeps playing until pause.
 * - Play and pause drive the shared autoplay intent (like the sound button):
 *   after play, the card the visitor swipes or scrolls to keeps playing by
 *   itself (muted, one at a time, the most visible card wins); after pause,
 *   no card plays until play is pressed again. Data saver and reduced motion
 *   always keep cards still unless the visitor presses play on that card.
 * - A card whose play button was pressed keeps playing even if another card is
 *   more visible, until it has been half on screen and drops below that again.
 * - A video stops when its card scrolls out of view (below 25 % visible) or
 *   stops being the focused card of its rail.
 *
 * @param videoSrc The video URL. Pass `undefined` when the media is not a video.
 * @param isPreviewEligible False once the card is no longer the focused card in
 *   its rail (or while the rail is being dragged); a running video then stops.
 */
export function useVideoFeed(videoSrc?: string, isPreviewEligible = true) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reducedMotion = useReducedMotion();
  const dataSaver = useDataSaver();
  const { disableAutoplay } = useAutoplayPolicy();
  // Cards keep their idle look (for example the sound button) where the page
  // and the visitor's settings would have allowed automatic playback before.
  const quietByPreference = reducedMotion || dataSaver || disableAutoplay;
  const autoplayEnabled = useVideoAutoplayStore((s) => s.autoplayEnabled);
  const setAutoplayEnabled = useVideoAutoplayStore((s) => s.setAutoplayEnabled);
  const followsIntent = autoplayEnabled && !reducedMotion && !dataSaver;
  const manager = useVideoPlaybackManager();
  // True while this card plays because the visitor pressed its play button.
  const previewingRef = useRef(false);
  // The file changed (HD or light copy) while this card was playing: play on.
  const resumeRef = useRef(false);
  const ratioRef = useRef(0);
  // A pressed card may start less than half on screen; it only gives way to a
  // more visible card after it has been at least half on screen.
  const reachedHalfRef = useRef(false);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followsIntentRef = useRef(followsIntent);
  const eligibleRef = useRef(isPreviewEligible);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current !== null) {
      clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  // The `<video>` only exists once there is a file to play, so these follow it.
  const hasVideo = Boolean(videoSrc);
  const isPlaying = useVideoPlaying(videoRef, videoSrc);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onPause = () => {
      if (el.paused) previewingRef.current = false;
    };
    el.addEventListener("pause", onPause);
    return () => {
      el.removeEventListener("pause", onPause);
      clearReleaseTimer();
      releaseVideoElement(el);
    };
  }, [hasVideo, clearReleaseTimer]);

  const stopPlayback = useCallback(
    (el: HTMLVideoElement) => {
      previewingRef.current = false;
      if (!el.paused) el.pause();
      manager.releasePriority(el);
      manager.updateVisibility(el, 0);
    },
    [manager]
  );

  /** Lets this card compete for playback, or stops it, from its current state. */
  const sync = useCallback(
    (el: HTMLVideoElement) => {
      if (!videoSrc) return;
      const ratio = ratioRef.current;
      const eligible = eligibleRef.current;
      const competes =
        followsIntentRef.current &&
        eligible &&
        (ratio >= AUTOPLAY_MIN_RATIO || (ratio >= PLAYING_MIN_RATIO && !el.paused));
      if (competes) {
        // Once the card played from its button drops below half on screen, the
        // most visible card takes over.
        if (ratio >= AUTOPLAY_MIN_RATIO) reachedHalfRef.current = true;
        else if (reachedHalfRef.current) manager.releasePriority(el);
        if (el.getAttribute("src") !== videoSrc) el.src = videoSrc;
        // The manager plays the most visible competing card and pauses the rest.
        manager.updateVisibility(el, ratio);
        return;
      }
      // A card played from its button keeps playing while it stays in view.
      if (previewingRef.current && eligible && ratio >= PLAYING_MIN_RATIO) return;
      stopPlayback(el);
    },
    [videoSrc, manager, stopPlayback]
  );

  // Register with the manager and report how much of the card is on screen.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;

    manager.register(el);
    if (resumeRef.current) {
      resumeRef.current = false;
      previewingRef.current = true;
      el.src = videoSrc;
      manager.requestPriority(el);
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        ratioRef.current = entry.isIntersecting ? entry.intersectionRatio : 0;
        if (ratioRef.current > 0) {
          clearReleaseTimer();
        } else {
          clearReleaseTimer();
          releaseTimerRef.current = setTimeout(() => {
            releaseTimerRef.current = null;
            if (ratioRef.current === 0 && el.paused) {
              releaseVideoElement(el);
            }
          }, offscreenVideoReleaseMs());
        }
        sync(el);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );

    observer.observe(el);
    return () => {
      clearReleaseTimer();
      observer.disconnect();
      resumeRef.current = !el.paused;
      manager.unregister(el);
    };
  }, [videoSrc, manager, sync, clearReleaseTimer]);

  // Re-check when the shared intent or the card's focus in its rail changes:
  // pause anywhere stops every card; focus moving on hands playback over.
  useEffect(() => {
    followsIntentRef.current = followsIntent;
    eligibleRef.current = isPreviewEligible;
    const el = videoRef.current;
    if (el) sync(el);
  }, [followsIntent, isPreviewEligible, sync]);

  // Play button: play this card now and keep playing cards as the visitor
  // moves on; pause stops it and every other card.
  const togglePlayback = useCallback(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;

    if (el.paused) {
      clearReleaseTimer();
      if (el.getAttribute("src") !== videoSrc) {
        el.src = videoSrc;
      }
      previewingRef.current = true;
      reachedHalfRef.current = ratioRef.current >= AUTOPLAY_MIN_RATIO;
      setAutoplayEnabled(true);
      manager.requestPriority(el);
    } else {
      setAutoplayEnabled(false);
      stopPlayback(el);
    }
  }, [videoSrc, manager, stopPlayback, setAutoplayEnabled, clearReleaseTimer]);

  return { videoRef, isPlaying, togglePlayback, reducedMotion: quietByPreference };
}
