"use client";

import type { ComponentPropsWithRef } from "react";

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
          // The browser handles subsequent resizes in CSS. No frame callbacks.
          const video = event.currentTarget;
          const mark = video.nextElementSibling;
          if (
            mark instanceof HTMLElement &&
            mark.hasAttribute("data-video-watermark") &&
            video.videoWidth &&
            video.videoHeight
          ) {
            mark.style.setProperty("--video-ratio", String(video.videoWidth / video.videoHeight));
          }
          onLoadedMetadata?.(event);
        }}
      />
      <span aria-hidden="true" data-video-watermark="">
        <span>
          Verify<span>Mzansi</span>
        </span>
      </span>
    </>
  );
}
