"use client";

import { Play } from "lucide-react";
import { useOpenVideoMode } from "@/components/video-mode/video-mode-entry";
import { cn } from "@/lib/utils";

/**
 * The welcome's main button on phones and tablets, named for what it does
 * ("Swipe through listings"): opens Video mode on this
 * area's posts, keeping the list's filters. Video mode is for phones and
 * tablets (a desktop visit goes back to the list), so it hides on desktops
 * with a mouse, where Explore profiles takes its place.
 */
export function CategoryVideoModeButton({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  const open = useOpenVideoMode();
  return (
    <a
      href="/video-mode"
      onClick={open}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2.5 rounded-full pl-2 pr-6 text-base font-bold shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@media(min-width:1024px)_and_(pointer:fine)]:hidden",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/15"
      >
        <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
      </span>
      {label}
    </a>
  );
}
