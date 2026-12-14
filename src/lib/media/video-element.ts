/**
 * Shared browser `<video>` lifecycle and cover-frame helpers.
 */

/** Maximum width or height of a client-extracted cover frame (matches server cover limit). */
const MAX_COVER_FRAME_SIDE = 1080;

/**
 * Delay before releasing an off-screen card `<video>` element's media buffers.
 * Short scroll bounces stay instant on desktop; on mobile screens a tighter
 * 1 s window frees scarce hardware decoders quickly as users scroll feeds.
 */
const OFFSCREEN_VIDEO_RELEASE_MS = 5_000;
const MOBILE_OFFSCREEN_VIDEO_RELEASE_MS = 1_000;

export function offscreenVideoReleaseMs(): number {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 767px)").matches
  ) {
    return MOBILE_OFFSCREEN_VIDEO_RELEASE_MS;
  }
  return OFFSCREEN_VIDEO_RELEASE_MS;
}

/**
 * Seeks a `<video>` element, preferring `fastSeek()` (nearest keyframe) during
 * continuous touch scrubbing so mobile decoders do not stall decoding every
 * intermediate frame.
 */
export function seekVideoElement(video: HTMLVideoElement, time: number, fast = false): number {
  const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  const clamped = maxTime === null ? Math.max(0, time) : Math.min(Math.max(time, 0), maxTime);
  if (fast && typeof video.fastSeek === "function") {
    video.fastSeek(clamped);
  } else {
    video.currentTime = clamped;
  }
  return clamped;
}

/**
 * Throttles continuous scrub seeks on a `<video>` element using `fastSeek()`
 * (at most once per `intervalMs`) while keeping exact final seeking on release.
 */
export function createThrottledVideoSeeker(
  getVideo: () => HTMLVideoElement | null,
  intervalMs = 60
) {
  let lastSeekAt = 0;
  let pendingTime: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    seek(time: number, scrubbing: boolean): number {
      const video = getVideo();
      if (!video) return time;
      const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
      const clamped = maxTime === null ? Math.max(0, time) : Math.min(Math.max(time, 0), maxTime);
      if (!scrubbing) {
        clear();
        pendingTime = null;
        return seekVideoElement(video, clamped, false);
      }
      const now = performance.now();
      if (now - lastSeekAt >= intervalMs) {
        lastSeekAt = now;
        pendingTime = null;
        return seekVideoElement(video, clamped, true);
      }
      pendingTime = clamped;
      if (timer === null) {
        timer = setTimeout(
          () => {
            timer = null;
            if (pendingTime === null) return;
            const target = pendingTime;
            pendingTime = null;
            lastSeekAt = performance.now();
            const currentVideo = getVideo();
            if (currentVideo) seekVideoElement(currentVideo, target, true);
          },
          intervalMs - (now - lastSeekAt)
        );
      }
      return clamped;
    },
    flush(): void {
      clear();
      const target = pendingTime;
      pendingTime = null;
      const video = getVideo();
      if (video && target !== null) {
        seekVideoElement(video, target, false);
      }
    },
    cancel(): void {
      clear();
      pendingTime = null;
    },
  };
}

/**
 * Attaches shared buffering-spinner and stall-recovery listeners to a `<video>`
 * element. Clears buffering reliably on playing/canplay/pause/ended/error and
 * performs at most two gentle nudges if playback stalls mid-stream.
 */
export function attachVideoResilience(
  video: HTMLVideoElement,
  onBufferingChange: (buffering: boolean) => void,
  options?: { spinnerDelayMs?: number; stallTimeoutMs?: number; maxRecoveries?: number }
): () => void {
  const spinnerDelayMs = options?.spinnerDelayMs ?? 400;
  const stallTimeoutMs = options?.stallTimeoutMs ?? 3_500;
  const maxRecoveries = options?.maxRecoveries ?? 2;
  let spinnerTimer: ReturnType<typeof setTimeout> | null = null;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let recoveries = 0;
  let stalledAtTime = -1;

  const clearSpinner = () => {
    if (spinnerTimer !== null) {
      clearTimeout(spinnerTimer);
      spinnerTimer = null;
    }
    onBufferingChange(false);
  };

  const clearStall = () => {
    if (stallTimer !== null) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const armSpinner = () => {
    if (video.paused || video.ended) return;
    if (spinnerTimer !== null) clearTimeout(spinnerTimer);
    spinnerTimer = setTimeout(() => {
      spinnerTimer = null;
      if (!video.paused && !video.ended && video.readyState < 3) {
        onBufferingChange(true);
      }
    }, spinnerDelayMs);
  };

  const onWaiting = () => {
    armSpinner();
  };

  const onStalled = () => {
    if (video.paused || video.ended) return;
    armSpinner();
    clearStall();
    stalledAtTime = video.currentTime;
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (
        video.paused ||
        video.ended ||
        video.readyState >= 3 ||
        video.currentTime !== stalledAtTime ||
        recoveries >= maxRecoveries
      ) {
        return;
      }
      recoveries += 1;
      // Gently nudge the decoder at the current position without losing audio unlock.
      if (Number.isFinite(video.currentTime)) {
        video.currentTime = video.currentTime;
      }
      void video.play().catch(() => {
        // Autoplay or network refusal is handled by the caller's normal UI.
      });
    }, stallTimeoutMs);
  };

  const onHealthy = () => {
    recoveries = 0;
    clearStall();
    clearSpinner();
  };

  const onStop = () => {
    clearStall();
    clearSpinner();
  };

  video.addEventListener("waiting", onWaiting);
  video.addEventListener("stalled", onStalled);
  video.addEventListener("playing", onHealthy);
  video.addEventListener("canplay", clearSpinner);
  video.addEventListener("pause", onStop);
  video.addEventListener("ended", onStop);
  video.addEventListener("error", onStop);

  return () => {
    clearStall();
    clearSpinner();
    video.removeEventListener("waiting", onWaiting);
    video.removeEventListener("stalled", onStalled);
    video.removeEventListener("playing", onHealthy);
    video.removeEventListener("canplay", clearSpinner);
    video.removeEventListener("pause", onStop);
    video.removeEventListener("ended", onStop);
    video.removeEventListener("error", onStop);
  };
}

/**
 * Scales a cover-frame canvas to at most 1080 px on the longest side without
 * upscaling, preventing 4K phone videos from creating >5 MB JPEGs or hitting
 * iOS Safari's canvas memory limit.
 */
export function coverFrameSize(width: number, height: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: 0, height: 0 };
  const longest = Math.max(width, height);
  if (longest <= MAX_COVER_FRAME_SIDE) return { width, height };
  const scale = MAX_COVER_FRAME_SIDE / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Builds a JPEG poster filename from a video filename (handling extensionless names). */
export function posterFileName(videoName: string): string {
  const trimmed = videoName.trim() || "video";
  return /\.[^.]+$/.test(trimmed)
    ? trimmed.replace(/\.[^.]+$/, "_poster.jpg")
    : `${trimmed}_poster.jpg`;
}

/**
 * Releases a `<video>` element's buffered media and hardware decoder slot.
 * Safe to call repeatedly or when no `src` was assigned yet.
 */
export function releaseVideoElement(el: HTMLVideoElement | null | undefined): void {
  if (!el) return;
  el.pause();
  if (!el.hasAttribute("src")) return;
  el.removeAttribute("src");
  el.load();
}
