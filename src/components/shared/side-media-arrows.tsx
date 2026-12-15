"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Room each side of the card for a 36px arrow and its gap. */
const ROOM_PX = 42;

/**
 * Previous/next arrows for a post's photos on phones and tablets, centred on
 * the card's height. They sit in the empty space either side of the card so
 * they never cover the photo; only where that space is too narrow do they move
 * onto the card's edges. From 1024px the gallery's own arrows take over.
 */
export function SideMediaArrows({
  onPrevious,
  onNext,
  canPrevious,
  canNext,
  hidden = false,
  className,
  children,
}: {
  onPrevious: () => void;
  onNext: () => void;
  canPrevious: boolean;
  canNext: boolean;
  /** Only one photo or video: no arrows, just the card. */
  hidden?: boolean;
  /** Sizing for the wrapper, which must be exactly as wide as the card. */
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [outside, setOutside] = useState(true);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      // The room ends at the screen's edge or at the nearest parent that clips.
      let left = 0;
      let right = document.documentElement.clientWidth;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX === "visible") continue;
        const bounds = parent.getBoundingClientRect();
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      setOutside(Math.min(box.left - left, right - box.right) >= ROOM_PX);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const arrow = cn(
    "absolute top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-30 lg:hidden",
    outside
      ? "border border-border bg-card text-foreground shadow-md hover:bg-muted focus-visible:ring-ring"
      : "bg-black/60 text-white hover:bg-black/80 focus-visible:ring-white"
  );

  return (
    <div
      ref={ref}
      className={cn("relative", className)}
      data-side-arrows={outside ? "outside" : "inside"}
    >
      {children}
      {hidden ? null : (
        <>
          <button
            type="button"
            onClick={onPrevious}
            disabled={!canPrevious}
            aria-label="Show the previous photo or video"
            data-carousel-control="true"
            className={cn(arrow, outside ? "right-full mr-1.5" : "left-2")}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={!canNext}
            aria-label="Show the next photo or video"
            data-carousel-control="true"
            className={cn(arrow, outside ? "left-full ml-1.5" : "right-2")}
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}
