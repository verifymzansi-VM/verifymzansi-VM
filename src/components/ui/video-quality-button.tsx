"use client";

import { cn } from "@/lib/utils";
import { chooseVideoQuality } from "@/hooks/use-video-source";

/**
 * The HD choice (video plan, phase 3; approved by the owner 2026-12-01): a
 * 32 px see-through circle reading "HD" inside a 44 px touch area, at the top
 * left of the video, styled like the sound button. Lit when the video plays in
 * HD; pressing it switches every video on the page between HD and the light
 * copy. Shown only for a video that has a light copy.
 */
export function VideoQualityButton({
  hd,
  inert,
  className,
}: {
  hd: boolean;
  /** Out of reach while faded with the other controls. */
  inert?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      inert={inert}
      data-carousel-control="true"
      data-vm-control
      // Cards and carousels must not read the press as a tap on the media.
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        chooseVideoQuality(hd ? "light" : "hd");
      }}
      aria-label="HD"
      aria-pressed={hd}
      className={cn(
        "absolute left-1 top-1 z-20 flex h-11 w-11 touch-manipulation select-none items-center justify-center rounded-full text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300",
        className
      )}
    >
      <span
        className={cn(
          "flex h-8 w-8 items-center justify-center rounded-full bg-brand-green-950/75 text-[11px] font-bold ring-1",
          hd ? "text-brand-gold-300 ring-brand-gold-300/70" : "text-white/70 ring-white/20"
        )}
      >
        HD
      </span>
    </button>
  );
}
