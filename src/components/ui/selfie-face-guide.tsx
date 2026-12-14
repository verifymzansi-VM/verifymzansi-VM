"use client";

import { documentRect } from "./camera-capture-helpers";
import { useEffect, useState, type RefObject } from "react";
import { getSelfiePreviewRect } from "@/lib/verification/selfie-framing";

/** Place the guide over camera pixels, never over the letterboxed margins. */
export function SelfieFaceGuide({
  videoRef,
  passed,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  passed: boolean;
}) {
  const preview = usePreviewRect(videoRef);
  if (!preview) return null;
  return (
    <div
      data-testid="selfie-face-guide"
      className="pointer-events-none absolute flex items-center justify-center"
      style={{ left: preview.left, top: preview.top, width: preview.width, height: preview.height }}
      aria-hidden="true"
    >
      <svg
        className="h-[80%] w-[80%] overflow-visible"
        viewBox="0 0 300 400"
        preserveAspectRatio="xMidYMid meet"
      >
        <ellipse
          cx="150"
          cy="200"
          rx="147"
          ry="197"
          fill="none"
          style={{ filter: "drop-shadow(0 0 2px black)" }}
          stroke={passed ? "#72d2ab" : "white"}
          strokeWidth={passed ? "3" : "2"}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

function usePreviewRect(videoRef: RefObject<HTMLVideoElement | null>) {
  const [preview, setPreview] = useState<ReturnType<typeof getSelfiePreviewRect>>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () =>
      setPreview(
        getSelfiePreviewRect(
          video.videoWidth,
          video.videoHeight,
          video.clientWidth,
          video.clientHeight
        )
      );
    update();
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("resize", update);
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(video);
    return () => {
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [videoRef]);

  return preview;
}

export function DocumentGuide({
  videoRef,
  format,
  steady,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  format: "card" | "book";
  steady: boolean;
}) {
  const preview = usePreviewRect(videoRef);
  if (!preview) return null;
  const box = documentRect(preview.width, preview.height, format);
  return (
    <div
      className="pointer-events-none absolute rounded-xl border border-white/70"
      style={{
        boxShadow: "0 0 0 100vmax rgb(0 0 0 / 0.42)",
        left: preview.left + box.left,
        top: preview.top + box.top,
        width: box.width,
        height: box.height,
      }}
      aria-hidden="true"
    >
      {[
        "top-0 left-0",
        "top-0 right-0 rotate-90",
        "bottom-0 right-0 rotate-180",
        "bottom-0 left-0 -rotate-90",
      ].map((position) => (
        <span
          key={position}
          className={`absolute h-7 w-7 ${position} ${steady ? "border-brand-green-300" : "border-white"}`}
          style={{ margin: -1, borderWidth: "4px 0 0 4px", borderTopLeftRadius: "0.75rem" }}
        />
      ))}
    </div>
  );
}
