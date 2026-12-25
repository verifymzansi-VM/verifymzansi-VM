import Link from "next/link";
import { Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FREE_SLOTS_LABEL } from "@/components/billing/slot-wording";

export interface SlotUsageEntry {
  id: string;
  source: string;
  area: string | null;
  planName: string | null;
  status: string;
  slotCapacity: number;
  activeUsage: number;
  activationCount: number;
  activationLimitTotal: number | null;
  activationLimitPerPeriod: number | null;
  activationPeriodDays: number;
  periodActivations: number;
  startsAt: string;
  expiresAt: string;
  autoRenew: boolean;
  sponsored: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  RETAIL_PAID: "Paid slot",
  LEGACY_PLAN: "Earlier plan (honoured until expiry)",
  ENTERPRISE_PLAN: "Multi-listing package",
  ENTERPRISE_CONTRACT: "Enterprise package",
  STRATEGIC_INDIVIDUAL: "Launch access",
  FOUNDING_COMMERCIAL_PARTNER: "Launch access",
  FOUNDING_ORGANISATION: "Founding organisation",
  SPONSORED_ORGANISATION_MEMBER: "Sponsored by an organisation",
  ADMIN_GRANT: FREE_SLOTS_LABEL,
  FREE_CREDIT: FREE_SLOTS_LABEL,
};

const AREA_LABELS: Record<string, string> = {
  MZANSI_MARKET: "Mzansi Market",
  MZANSI_BUSINESS: "Mzansi Business",
  PROMOTIONS_EVENTS: "Tourism & Events",
};

const date = new Intl.DateTimeFormat("en-ZA", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Johannesburg",
});

const saDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" });

/** What sits under a card's name: where the slot comes from when the name does
 * not say it already, or that free slots are never charged. */
function sourceNote(name: string, source: string): string | null {
  const label = SOURCE_LABELS[source];
  if (label && label !== name) return label;
  return label === FREE_SLOTS_LABEL ? "Never charged" : null;
}

/**
 * Slots with the same plan, section and end day show as one card (25 equal
 * grants: "3 of 25 slots in use"). Activations are per grant, so a group of
 * more than one leaves them out (`grants` > 1).
 */
function groupEqualSlots(entries: SlotUsageEntry[]) {
  const groups = new Map<string, SlotUsageEntry & { grants: number }>();
  for (const entry of entries) {
    const key = [
      entry.planName ?? entry.source,
      entry.source,
      entry.area,
      entry.sponsored,
      entry.autoRenew,
      saDay.format(new Date(entry.expiresAt)),
    ].join("|");
    const group = groups.get(key);
    if (group) {
      group.slotCapacity += entry.slotCapacity;
      group.activeUsage += entry.activeUsage;
      group.grants += 1;
    } else groups.set(key, { ...entry, grants: 1 });
  }
  return [...groups.values()];
}

/** Active posting slots: capacity, usage, activations and expiry per plan. */
export function SlotUsageCard({ entries }: { entries: SlotUsageEntry[] }) {
  const current = groupEqualSlots(entries.filter((entry) => entry.status === "active"));
  const ended = entries.filter((entry) => entry.status !== "active").slice(0, 3);

  if (current.length === 0 && ended.length === 0) return null;

  return (
    <Card data-testid="slot-usage-card">
      <CardContent className="space-y-4 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers aria-hidden="true" className="h-5 w-5 text-brand-green" />
            <h2 className="font-display text-base font-semibold">Posting slots</h2>
          </div>
          <Button asChild variant="outline" size="sm" className="h-11 rounded-full">
            <Link href="/billing">Add a slot</Link>
          </Button>
        </div>

        {current.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active slot right now. Ended posts are deleted after 3 days — choose a slot above
            whenever you&apos;re ready to post.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {current.map((entry) => {
              const pct = entry.slotCapacity
                ? Math.min(100, Math.round((entry.activeUsage / entry.slotCapacity) * 100))
                : 0;
              const activationLimit =
                entry.activationLimitTotal ?? entry.activationLimitPerPeriod ?? null;
              const activationsUsed =
                entry.activationLimitTotal !== null
                  ? entry.activationCount
                  : entry.periodActivations;
              const name = entry.planName ?? SOURCE_LABELS[entry.source] ?? "Plan";
              return (
                <li key={entry.id} className="rounded-xl border border-border/70 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{name}</p>
                    {entry.sponsored ? <Badge variant="secondary">Sponsored</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[
                      sourceNote(name, entry.source),
                      entry.area ? AREA_LABELS[entry.area] : "All sections",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <div className="mt-2 flex items-baseline justify-between text-sm">
                    <span>
                      <strong>{entry.activeUsage}</strong> of {entry.slotCapacity} slot
                      {entry.slotCapacity === 1 ? "" : "s"} in use
                    </span>
                    <span className="text-xs text-muted-foreground">
                      until {date.format(new Date(entry.expiresAt))}
                    </span>
                  </div>
                  <div
                    className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={entry.slotCapacity}
                    aria-valuenow={entry.activeUsage}
                    aria-label="Slots in use"
                  >
                    <div
                      className="h-full rounded-full bg-brand-green"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {activationLimit !== null && entry.grants === 1 ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {activationsUsed} of {activationLimit} new posts used
                      {entry.activationLimitTotal === null
                        ? ` in the last ${entry.activationPeriodDays} days`
                        : " on this credit"}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {entry.autoRenew ? "Renews automatically" : "Does not renew automatically"}
                  </p>
                </li>
              );
            })}
          </ul>
        )}

        {ended.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            Recently ended:{" "}
            {ended
              .map(
                (entry) =>
                  `${entry.planName ?? SOURCE_LABELS[entry.source] ?? "Plan"} (${date.format(new Date(entry.expiresAt))})`
              )
              .join(", ")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
