"use client";

import type { ComponentPropsWithRef } from "react";

/** Discourage casual saves without interfering with seek, sound or full screen. */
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
