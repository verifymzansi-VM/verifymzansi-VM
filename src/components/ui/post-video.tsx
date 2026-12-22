"use client";

import type { ComponentPropsWithRef } from "react";

/**
 * Tells the mark the picture's shape; CSS handles later resizes, so there are
 * no frame callbacks. Also runs when the mark mounts: a video in the server's
 * page can load its details before React listens for them.
 */
function fitMark(mark: Element | null) {
  if (!(mark instanceof HTMLElement) || !mark.hasAttribute("data-video-watermark")) return;
  const video = mark.previousElementSibling;
  if (video instanceof HTMLVideoElement && video.videoWidth && video.videoHeight) {
    mark.style.setProperty("--video-ratio", String(video.videoWidth / video.videoHeight));
  }
}

/**
 * The mark is part of the player, never the source file or a captured frame.
 * Public players and gallery fullscreen keep the video and mark together.
 * An OS player taking over the video alone may omit page overlays.
 */
export function PostVideo({ onLoadedMetadata, ...props }: ComponentPropsWithRef<"video">) {
  return (
    <>
      <video
        {...props}
        controlsList="nodownload"
        draggable={false}
        onContextMenu={(event) => event.preventDefault()}
        style={{ ...props.style, WebkitTouchCallout: "none" }}
        onLoadedMetadata={(event) => {
          fitMark(event.currentTarget.nextElementSibling);
          onLoadedMetadata?.(event);
        }}
      />
      <span ref={fitMark} aria-hidden="true" data-video-watermark="">
        <span>
          Verify<span>Mzansi</span>
        </span>
      </span>
    </>
  );
}
