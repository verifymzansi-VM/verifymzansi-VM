/**
 * Shared browser `<video>` lifecycle and cover-frame helpers.
 */

/** Maximum width or height of a client-extracted cover frame (matches server cover limit). */
const MAX_COVER_FRAME_SIDE = 1080;

/**
 * Delay before releasing an off-screen card `<video>` element's media buffers.
 * Short scroll bounces stay instant; scrolling down a long feed frees mobile
 * hardware decoders so iOS Safari and Android Chrome do not exhaust them.
 */
export const OFFSCREEN_VIDEO_RELEASE_MS = 5_000;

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
