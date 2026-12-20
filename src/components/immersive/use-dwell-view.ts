"use client";

import { useEffect, useRef } from "react";
import type { FeedSlide } from "@/lib/feed/types";
import { trackContentViewAfterDwell } from "@/lib/views/content-views";

/**
 * Records one page view for the post on screen (both viewers). Moving through
 * the post's own photos and videos never counts it again; a hidden tab pauses
 * the countdown. If the visitor swipes away after 2 seconds while the request
 * is in flight, the slide's count still updates while the viewer stays mounted.
 */
export function useDwellView(
  slide: FeedSlide | undefined,
  surface: string | null,
  onCounted: (slide: FeedSlide) => void
) {
  // The latest callback, so a new one never restarts the countdown.
  const counted = useRef(onCounted);
  const mounted = useRef(true);
  useEffect(() => {
    counted.current = onCounted;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!slide || !surface) return;
    return trackContentViewAfterDwell(
      {
        type: slide.targetType,
        id: slide.id,
        source: "page",
        surface,
      },
      () => {
        if (mounted.current) counted.current(slide);
      },
      { notifyAfterCancel: true }
    );
  }, [slide, surface]);
}
