import {
  deriveCheckStatus,
  type BusinessCheckKind,
  type CheckCase,
  type CheckStickers,
} from "./check-status";
import { businessCheckBadge } from "./check-notice";

/**
 * What deleting a business takes away: its badges and any check still open.
 * Shown in the delete confirmation so the owner is never surprised that a
 * "Viewed by VerifyMzansi" request or a CIPC badge is gone. Pure: no reads.
 */
export function businessDeleteLosses(
  stickers: CheckStickers,
  cases: readonly CheckCase[],
  now: number = Date.now()
): string[] {
  const losses: string[] = [];
  for (const kind of ["cipc", "seen"] as const satisfies readonly BusinessCheckKind[]) {
    const status = deriveCheckStatus(stickers, cases, kind, now);
    const badge = businessCheckBadge(kind);
    if (status.earned) losses.push(`the ${badge} badge`);
    else if (status.state === "in_review" || status.state === "needs_you")
      losses.push(`a ${badge} check in progress`);
  }
  return losses;
}

/** One sentence for the confirmation, or null when nothing is lost. */
export function businessDeleteWarning(losses: readonly string[]): string | null {
  if (!losses.length) return null;
  const list =
    losses.length === 1
      ? losses[0]
      : `${losses.slice(0, -1).join(", ")} and ${losses[losses.length - 1]}`;
  return `This business has ${list}. Deleting it removes ${losses.length === 1 ? "it" : "them"} from this business.`;
}
