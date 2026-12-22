"use client";

import type { ComponentPropsWithRef } from "react";

/**
 * A posted video. Nothing is drawn over the picture; supporting browsers hide
 * their own save options (the player's download button, the context menu and
 * the long-press sheet).
 */
export function PostVideo(props: ComponentPropsWithRef<"video">) {
  return (
    <video
      {...props}
      controlsList="nodownload"
      draggable={false}
      onContextMenu={(event) => event.preventDefault()}
      style={{ ...props.style, WebkitTouchCallout: "none" }}
    />
  );
}
