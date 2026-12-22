import { useEffect, useState } from "react";

/** Every event after which a `<video>` may have started or stopped. */
const PLAYBACK_EVENTS = ["play", "playing", "pause", "ended", "emptied"] as const;

/**
 * True while the `<video>` plays, read from the element itself so a play or
 * pause button always matches what is on screen.
 *
 * - A card first renders without its `<video>` while the browser chooses the
 *   light or HD file, so the listeners follow `videoSrc`, not the first render.
 * - Loading another file stops a video without a `pause` event; `emptied`
 *   covers that.
 */
export function useVideoPlaying(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  videoSrc: string | undefined
): boolean {
  const [isPlaying, setIsPlaying] = useState(false);
  const hasVideo = Boolean(videoSrc);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const sync = () => setIsPlaying(!el.paused && !el.ended);
    for (const type of PLAYBACK_EVENTS) el.addEventListener(type, sync);
    return () => {
      for (const type of PLAYBACK_EVENTS) el.removeEventListener(type, sync);
      // The next `<video>` starts paused.
      setIsPlaying(false);
    };
  }, [videoRef, hasVideo]);

  return isPlaying;
}
