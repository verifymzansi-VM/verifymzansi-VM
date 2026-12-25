import type { FoundationMySlots } from "@/lib/foundation/billing-runtime";

type Slot = FoundationMySlots["slots"][number];
type Source = Slot["source"];

/** Slots VerifyMzansi gives at no charge, called the same everywhere. */
export const FREE_SLOTS_LABEL = "Free slots from VerifyMzansi";

const SOURCE_LABELS: Record<Source, string> = {
  retail_paid: "Paid slot",
  intro_trial: "Free first post",
  staff_grant: FREE_SLOTS_LABEL,
  free_credit: FREE_SLOTS_LABEL,
  contract: "Contract slot",
  sponsorship: "Sponsored place",
};

/** Slots that cost the member nothing: given by VerifyMzansi, or the free first post. */
const FREE_SOURCES: ReadonlySet<Source> = new Set(["staff_grant", "free_credit", "intro_trial"]);

/** The member's running free slots: how many there are and how many hold a post. */
export function freeSlotUsage(slots: Slot[]) {
  const free = slots.filter(
    (slot) => slot.state === "active" && !slot.individual && FREE_SOURCES.has(slot.source)
  );
  return {
    total: free.reduce((sum, slot) => sum + slot.places, 0),
    used: free.reduce((sum, slot) => sum + slot.posts.length, 0),
  };
}

/** A slot's name: "Individual slot", "Paid by …", "Free slots from VerifyMzansi". */
export function slotKindName(slot: Pick<Slot, "individual" | "source" | "sponsor">) {
  if (slot.individual) return "Individual slot";
  if (slot.source === "sponsorship" && slot.sponsor) return `Paid by ${slot.sponsor}`;
  return SOURCE_LABELS[slot.source];
}

/**
 * The count of a group of slots, shown beside its name. Unused slots are
 * "empty", never "free" (which means no charge): "25 slots, 10 in use, 15 empty".
 */
export function slotGroupCount(places: number, used: number) {
  const empty = Math.max(0, places - used);
  return `${places} slot${places === 1 ? "" : "s"}, ${used} in use, ${empty} empty`;
}
