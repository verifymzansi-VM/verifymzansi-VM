import type { MarketplaceArea } from "@/types/enums";

type SlotEntry = {
  area: string | null;
  status: string;
  slotCapacity: number;
  activeUsage: number;
};

/**
 * Empty slots the owner can post into in `area`: active slots for that section
 * plus active slots that cover every section (area null). A slot whose posts
 * fill it, or that has ended, adds nothing.
 */
export function emptySlotsInArea(entries: readonly SlotEntry[], area: MarketplaceArea): number {
  return entries
    .filter((entry) => entry.status === "active" && (entry.area === null || entry.area === area))
    .reduce((sum, entry) => sum + Math.max(0, entry.slotCapacity - entry.activeUsage), 0);
}
