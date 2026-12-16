import Link from "next/link";
import { Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatSaLongDate } from "@/lib/utils/format";
import type { FoundationMySlots } from "@/lib/foundation/billing-runtime";
import { slotGroupCount, slotKindName } from "@/components/billing/slot-wording";

type Slot = FoundationMySlots["slots"][number];

/** Running slots with the same kind and end date, as one line. */
function currentGroups(slots: Slot[]) {
  const groups = new Map<string, Slot[]>();
  for (const slot of slots.filter((each) => each.state === "active")) {
    const key = [slot.source, slot.sponsor ?? "", slot.individual, slot.ends_at].join("|");
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  return [...groups.values()];
}

/**
 * The member's current plan or credit at the top of Plans and billing:
 * "VerifyMzansi credit: 25 slots from VerifyMzansi (free), 10 in use, 15 empty,
 * until 24 May 2027". Nothing when no slot is running.
 */
export function CurrentSlotsSummary({ slots }: { slots: Slot[] }) {
  const groups = currentGroups(slots);
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="current-slots-title"
      className="mx-auto w-full max-w-5xl rounded-2xl border border-border/70 bg-card p-4 elev-xs sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="current-slots-title"
          className="flex items-center gap-2 font-display text-base font-semibold"
        >
          <Layers aria-hidden="true" className="h-5 w-5 text-brand-green" />
          Your current slots
        </h2>
        <Button asChild variant="outline" size="sm" className="h-11 rounded-full">
          <Link href="/dashboard/slots">Manage my slots</Link>
        </Button>
      </div>
      <ul className="mt-3 space-y-2 text-sm">
        {groups.map((group) => {
          const slot = group[0]!;
          const used = group.reduce((sum, each) => sum + each.posts.length, 0);
          const places = group.reduce((sum, each) => sum + each.places, 0);
          return (
            <li key={slot.id} className="rounded-xl bg-muted/50 px-3 py-2.5">
              <span className="font-semibold text-foreground">{slotKindName(slot)}</span>
              <span className="text-muted-foreground">
                {": "}
                {slotGroupCount(slot.source, places, used)}, until {formatSaLongDate(slot.ends_at)}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        Events are free and don&apos;t use a slot.
      </p>
    </section>
  );
}
