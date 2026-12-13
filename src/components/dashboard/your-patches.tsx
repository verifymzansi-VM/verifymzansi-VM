import Link from "next/link";

import { TrustPatch } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import type {
  BusinessCheckKind,
  VerificationSummary,
} from "@/lib/business-verification/check-status";

const KINDS: TrustPatchKind[] = ["id", "cipc", "seen"];

type Line = { earned: boolean; text: string };

/** Where one business badge stands across all the owner's businesses. */
function businessLine(summary: VerificationSummary, kind: BusinessCheckKind): Line {
  const list = summary.businesses.filter((b) => kind === "seen" || !b.listing);
  const earned = list.filter((b) => b[kind].earned).length;
  if (list.length && earned === list.length) return { earned: true, text: "Earned" };
  const prefix = earned > 0 ? `Earned on ${earned} of ${list.length} · ` : "";
  if (list.some((b) => b[kind].state === "needs_you"))
    return { earned: earned > 0, text: `${prefix}Needs you` };
  if (list.some((b) => b[kind].state === "in_review"))
    return { earned: earned > 0, text: `${prefix}In review` };
  if (list.some((b) => b[kind].state === "done" && b[kind].renewSoon && !b[kind].linked))
    return { earned: earned > 0, text: `${prefix}Renew soon` };
  return {
    earned: earned > 0,
    text: earned > 0 ? `Earned on ${earned} of ${list.length}` : "Get it",
  };
}

/**
 * "Your badges" for business owners: earned badges in full colour, the others
 * greyed. Every status comes from the same check status as the verification
 * hub, per business, and links there.
 */
export function YourPatches({
  summary,
  idReviewed,
}: {
  summary: VerificationSummary;
  /** The ID reviewed badge, from the same source as the hub. */
  idReviewed: boolean;
}) {
  const lines: Record<TrustPatchKind, Line> = {
    id: idReviewed ? { earned: true, text: "Earned" } : { earned: false, text: "Get it" },
    cipc: businessLine(summary, "cipc"),
    seen: businessLine(summary, "seen"),
  };

  return (
    <section aria-labelledby="your-patches-title" className="surface-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="your-patches-title" className="font-display text-lg font-semibold">
          Your badges
        </h2>
        <Link
          href="/verification"
          prefetch={false}
          className="text-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          See all checks
        </Link>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
        {KINDS.map((kind) => {
          const line = lines[kind];
          const done = line.text === "Earned";
          return (
            <li key={kind} className="flex items-center gap-3">
              {line.earned ? (
                <TrustPatch kind={kind} size="md" />
              ) : (
                // Greyed artwork only; the words below stay full contrast.
                <span className="opacity-50 grayscale">
                  <TrustPatch kind={kind} size="md" interactive={false} />
                </span>
              )}
              <span className="text-sm">
                <span className="block font-semibold text-foreground">
                  {TRUST_PATCH_COPY[kind].name}
                </span>
                {done ? (
                  <span className="text-muted-foreground">Earned</span>
                ) : (
                  <Link
                    href="/verification"
                    prefetch={false}
                    aria-label={`${line.text}: ${TRUST_PATCH_COPY[kind].name} badge`}
                    className="font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {line.text}
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
