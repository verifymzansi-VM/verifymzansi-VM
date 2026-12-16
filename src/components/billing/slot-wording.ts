import type { FoundationMySlots } from "@/lib/foundation/billing-runtime";

type Slot = FoundationMySlots["slots"][number];
type Source = Slot["source"];

const SOURCE_LABELS: Record<Source, string> = {
  retail_paid: "Paid slot",
  intro_trial: "Free first post",
  staff_grant: "Slot from VerifyMzansi",
  free_credit: "Free credits from VerifyMzansi",
  contract: "Contract slot",
  sponsorship: "Sponsored place",
};

/** Who gives the slot and that it costs nothing, said once beside the count. */
const ORIGIN: Partial<Record<Source, string>> = {
  staff_grant: "from VerifyMzansi (free)",
  free_credit: "from VerifyMzansi (free)",
  sponsorship: "paid by your sponsor",
  intro_trial: "(your free first post)",
};

/** A slot's name: "Individual slot", "Paid by …", "Free credits from VerifyMzansi: 3 posts". */
export function slotKindName(slot: Pick<Slot, "individual" | "source" | "sponsor" | "places">) {
  if (slot.individual) return "Individual slot";
  if (slot.source === "sponsorship" && slot.sponsor) return `Paid by ${slot.sponsor}`;
  if (slot.source === "free_credit")
    return `${SOURCE_LABELS.free_credit}: ${slot.places} post${slot.places === 1 ? "" : "s"}`;
  return SOURCE_LABELS[slot.source];
}

/**
 * The count of a group of slots without the double meaning of "free" (no
 * charge, or empty): "25 slots from VerifyMzansi (free), 10 in use, 15 empty".
 */
export function slotGroupCount(source: Source, places: number, used: number) {
  const origin = ORIGIN[source];
  const empty = Math.max(0, places - used);
  return `${places} slot${places === 1 ? "" : "s"}${origin ? ` ${origin}` : ""}, ${used} in use, ${empty} empty`;
}
