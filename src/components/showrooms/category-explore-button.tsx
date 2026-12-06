"use client";

import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLiveFront } from "./live-post-store";

/**
 * Desktop: opens the post at the front of the welcome's live deck in the post
 * viewer (video in the middle, details at the sides), which then continues
 * through the deck. Until the deck has a post, it goes to the listings.
 */
export function CategoryExploreButton({
  frontKey,
  label,
  fallbackHref,
  fallbackLabel,
  className,
}: {
  frontKey: string;
  label: string;
  fallbackHref: string;
  fallbackLabel: string;
  className?: string;
}) {
  const front = useLiveFront(frontKey);
  return (
    <a
      href={front ?? fallbackHref}
      className={cn(
        "hidden h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-bold shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@media(min-width:1024px)_and_(pointer:fine)]:inline-flex",
        className
      )}
    >
      {front ? label : fallbackLabel}
      <ArrowRight aria-hidden="true" className="h-4 w-4" />
    </a>
  );
}
