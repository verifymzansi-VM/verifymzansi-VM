/**
 * Can this browser show the picked video? (item 84, part D)
 *
 * Some phone videos (for example HEVC in Chrome) load with no picture: the
 * video element errors, or reports a 0 x 0 size. Such a file cannot give a
 * cover frame or a preview here. Up to the stored-file size (50 MB) it goes up
 * as it is: the server keeps it private, converts it and makes the post's
 * cover picture from it (like YouTube or Instagram make a thumbnail while
 * they process a video), so the post may be sent with no photo. A larger one
 * is refused when chosen instead of failing later at upload. When the browser
 * does not answer in time the video is accepted, and the existing conversion
 * and server checks decide.
 */

export const UNSUPPORTED_VIDEO_FORMAT_MESSAGE =
  "This video format isn't supported. Try saving it as MP4.";

const DECODE_TIMEOUT_MS = 8000;

/** False only when the browser clearly cannot show the video's picture. */
export function canBrowserShowVideo(file: Blob, timeoutMs = DECODE_TIMEOUT_MS): Promise<boolean> {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (showable: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(showable);
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.onloadedmetadata = () => finish(video.videoWidth > 0 && video.videoHeight > 0);
    video.onerror = () => finish(false);
    video.src = url;
  });
}

/** Under a video the server makes the cover picture of (amber status line). */
export const SERVER_COVER_NOTE = "We'll make the cover picture when the video is processed.";

/** Picked videos this browser cannot show that go up as they are (see above). */
const serverCoverVideos = new WeakSet<Blob>();

/** Marks a picked video this browser cannot show: the server converts it and makes its cover. */
export function markServerCoverVideo(file: Blob): void {
  serverCoverVideos.add(file);
}

/** Whether the server converts this picked video and makes its cover picture. */
export function needsServerCover(file: Blob | null | undefined): boolean {
  return !!file && serverCoverVideos.has(file);
}
