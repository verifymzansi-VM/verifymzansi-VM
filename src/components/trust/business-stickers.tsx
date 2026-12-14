import { Building2, Eye, IdCard } from "lucide-react";

import type { BusinessStickerState } from "@/lib/business-verification/public";
import { TrustPatch } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY } from "@/components/trust/trust-patch-copy";
import { cn } from "@/lib/utils";

function monthYear(iso: string): string {
  // Fixed time zone: server (UTC) and browser render the same month.
  return new Date(iso).toLocaleDateString("en-ZA", {
    month: "short",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  });
}

/** Visible short names on the larger (profile) patches; touch has no hover. */
const SHORT = { id: "ID reviewed", cipc: "CIPC registered", seen: "Viewed" } as const;

type PatchLabel = {
  key: "id" | "cipc" | "seen";
  /** Accessible name: name plus the checked line. */
  label: string;
  /** Checked line shown in the patch explanation. */
  detail?: string;
};

/** Accessible names for each patch, in display order. Missing patches are omitted. */
function businessStickerLabels(state: BusinessStickerState, idLabel: string): PatchLabel[] {
  const labels: PatchLabel[] = [];
  if (state.idReviewed) labels.push({ key: "id", label: idLabel });
  if (state.cipcCheckedAt) {
    const month = monthYear(state.cipcCheckedAt);
    labels.push({
      key: "cipc",
      label: `CIPC registered · checked ${month}`,
      detail: `Checked ${month}`,
    });
  }
  if (state.seenAt) {
    const where =
      state.seenMethod === "visit"
        ? `Visited${state.seenCity ? ` in ${state.seenCity}` : ""}`
        : "Seen on live video";
    const line = `${where} · ${monthYear(state.seenAt)}`;
    labels.push({ key: "seen", label: line, detail: line });
  }
  return labels;
}

const ICONS = { id: IdCard, cipc: Building2, seen: Eye } as const;

/** One-line meaning of each patch, for intros that link to the full help page. */
export const BUSINESS_STICKER_SUMMARIES = [
  {
    key: "id",
    icon: ICONS.id,
    name: TRUST_PATCH_COPY.id.name,
    summary: TRUST_PATCH_COPY.id.meaning,
  },
  {
    key: "cipc",
    icon: ICONS.cipc,
    name: TRUST_PATCH_COPY.cipc.name,
    summary: TRUST_PATCH_COPY.cipc.meaning,
  },
  {
    key: "seen",
    icon: ICONS.seen,
    name: TRUST_PATCH_COPY.seen.name,
    summary: TRUST_PATCH_COPY.seen.meaning,
  },
] as const;

/**
 * Up to three verification patches: ID reviewed (blue shield), CIPC
 * registered (copper hexagon), Viewed by VerifyMzansi (green rosette). Each is
 * a button that explains itself on tap or keyboard. Nothing renders for a
 * patch the business does not hold.
 */
export function BusinessStickers({
  state,
  size = "sm",
  className,
  idLabel = SHORT.id,
  interactive = true,
}: {
  state: BusinessStickerState;
  size?: "sm" | "md";
  className?: string;
  /** The ID patch's words; a post's seller block says "Poster ID reviewed". */
  idLabel?: string;
  /** False inside a link (cards): the patches then show without the explanation. */
  interactive?: boolean;
}) {
  const labels = businessStickerLabels(state, idLabel);
  if (!labels.length) return null;

  return (
    <ul
      aria-label="Verification"
      className={cn("flex flex-wrap items-center gap-1.5", size === "md" && "gap-3", className)}
    >
      {labels.map(({ key, label, detail }) => (
        <li key={key} className="flex">
          <TrustPatch
            kind={key}
            size={size}
            label={label}
            name={key === "id" ? idLabel : undefined}
            shortName={key === "id" ? idLabel : SHORT[key]}
            detail={detail}
            showName={size === "md"}
            interactive={interactive}
          />
        </li>
      ))}
    </ul>
  );
}
