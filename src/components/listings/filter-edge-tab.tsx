"use client";

import { SlidersHorizontal } from "lucide-react";
import { LiquidEdgeTab } from "@/components/ui/liquid-edge-tab";

/** Stay below the header; the resting place already sits above the phone tab bar. */
const TOP_CLEARANCE = 72;

/**
 * Phones and tablets: the lists' filters live in a drop of liquid on the right
 * wall (the same control as Video mode's tab). It starts at the bottom of the
 * wall, just above the tab bar, so it never sits over the middle of the cards.
 * Tap it or pull it away from the wall to open the filters; slide it up or down
 * to move it out of the way.
 */
export function FilterEdgeTab({
  label,
  count,
  open,
  onOpen,
}: {
  label: string;
  /** Filters in use: shown on the drop, with a gold rim. */
  count: number;
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <LiquidEdgeTab
      label={label}
      onActivate={onOpen}
      highlighted={count > 0}
      badge={count}
      pulse={count}
      ariaExpanded={open}
      ariaHasPopup="dialog"
      // Offsets saved against the old mid-screen resting place must not carry over.
      storageKey="vm:filters:tab-bottom-y"
      bounds={(restingTop) => ({
        min: TOP_CLEARANCE - restingTop,
        // It rests at the bottom: never lower, into the phone's home bar.
        max: 0,
      })}
      className="fixed right-[env(safe-area-inset-right)] bottom-[calc(92px+env(safe-area-inset-bottom))] z-40 lg:hidden"
    >
      <SlidersHorizontal className="h-4 w-4" />
    </LiquidEdgeTab>
  );
}
