/** A cover frame taken from a video file in the browser. */
import { coverFrameSize, posterFileName, releaseVideoElement } from "@/lib/media/video-element";

/**
 * Extract a poster frame from a video at a given seek time.
 * Returns a JPEG File (or null if extraction fails). Used where no frame
 * picker is on screen: the upload hook, and a submit made before the picker
 * had a frame (video-fast-upload.ts).
 */
export function extractVideoFrame(file: File, seekTimeSec: number = 1): Promise<File | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");

    let settled = false;
    const finish = (result: File | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      releaseVideoElement(video);
      URL.revokeObjectURL(url);
      video.remove();
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 15_000);

    const capture = () => {
      if (settled) return;
      try {
        const size = coverFrameSize(video.videoWidth, video.videoHeight);
        if (size.width === 0 || size.height === 0) {
          finish(null);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              finish(null);
              return;
            }
            finish(new File([blob], posterFileName(file.name), { type: "image/jpeg" }));
          },
          "image/jpeg",
          0.85
        );
      } catch {
        finish(null);
      }
    };

    video.addEventListener(
      "loadedmetadata",
      () => {
        if (settled) return;
        const dur = video.duration;
        // Seek to the earlier of seekTimeSec or 10% of duration
        const target = Math.max(
          0,
          Number.isFinite(dur) ? Math.min(seekTimeSec, dur * 0.1, dur - 0.01) : seekTimeSec
        );
        if (target === 0) {
          // Setting currentTime = 0 when already at 0 may not fire `seeked` on iOS Safari.
          if (video.readyState >= 2) capture();
          else video.addEventListener("loadeddata", capture, { once: true });
          return;
        }
        video.addEventListener("seeked", capture, { once: true });
        video.currentTime = target;
      },
      { once: true }
    );

    video.addEventListener("error", () => finish(null), { once: true });

    video.src = url;
  });
}
