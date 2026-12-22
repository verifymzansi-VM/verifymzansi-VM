/**
 * What the ID step of Get verified shows (Didit plan, section 3), worked out
 * from GET /api/verification/identity-check. Safe in client components.
 *
 * The staff setting decides the route. On "manual" (the starting value) the
 * database answers route "manual" with reason "mode" and the step stays the
 * camera route members see today. In staff-assisted mode a pause or the spending limit also answers
 * "manual" (reason "paused" or "limit"): the camera route, with one line
 * saying the automatic check isn't available right now (picture 08).
 */
export interface IdentityCheckRecord {
  id: string;
  status: string;
  session_url?: string | null;
  ask_person_until?: string | null;
  decline_reason?: string | null;
  can_ask_person?: boolean;
  asked_at?: string | null;
  with_person?: boolean;
  [key: string]: unknown;
}

export interface IdentityCheckAvailability {
  route: "manual" | "automatic";
  reason?: string | null;
  check?: IdentityCheckRecord | null;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
}

function isIdentityCheckRecord(value: unknown): value is IdentityCheckRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.status === "string" &&
    isOptionalNullableString(value.session_url) &&
    isOptionalNullableString(value.ask_person_until) &&
    isOptionalNullableString(value.decline_reason) &&
    isOptionalBoolean(value.can_ask_person) &&
    isOptionalNullableString(value.asked_at) &&
    isOptionalBoolean(value.with_person)
  );
}

export function parseIdentityCheckAvailability(value: unknown): IdentityCheckAvailability | null {
  if (!isRecord(value)) return null;
  if (value.route !== "manual" && value.route !== "automatic") return null;
  if (!isOptionalNullableString(value.reason)) return null;
  if (value.check !== undefined && value.check !== null && !isIdentityCheckRecord(value.check)) {
    return null;
  }
  return value as IdentityCheckAvailability;
}

/** Why an automatic check declined, in the member's words (the database
 * never names a ban, a duplicate or a risk score: identity_blocked covers a
 * banned ID number and one verified on another account alike). */
export type DeclineReason =
  | "id_unreadable"
  | "names_differ"
  | "under_18"
  | "photo_not_matched"
  | "not_confirmed"
  | "identity_blocked";

export type IdentityCheckView =
  /** Today's camera route; `fallback` adds the picture 08 line. */
  | { kind: "manual"; fallback: boolean }
  /** Picture 02: what the check asks, the consent tick, Start ID check. */
  | { kind: "start" }
  | { kind: "unavailable" }
  /** Picture 02b: the check inside the page. */
  | { kind: "frame"; url: string }
  /** Picture 03: the photos are in, the result is on its way. */
  | { kind: "checking" }
  /** Picture 04. */
  | { kind: "approved" }
  /** Picture 05: a person looks (staff final say, or the member asked). */
  | { kind: "with_staff" }
  /** Picture 06: fully automatic decline. */
  | {
      kind: "declined";
      checkId: string;
      reason: DeclineReason;
      canRetry: boolean;
      canAsk: boolean;
      askBy: string | null;
    };

const DECLINE_REASONS: readonly DeclineReason[] = [
  "id_unreadable",
  "names_differ",
  "under_18",
  "photo_not_matched",
  "not_confirmed",
  "identity_blocked",
];

export function identityCheckView(
  availability: IdentityCheckAvailability | null,
  {
    finished = false,
    tryAgain = false,
    idStepSettled = false,
    idStepApproved = false,
  }: {
    /** The frame said the member finished (a hint: the server has the result). */
    finished?: boolean;
    /** The member chose "Try the ID check again" after a decline. */
    tryAgain?: boolean;
    /** The steps, read again after this check's result, show no accepted or
     * waiting ID (sent back, rejected, or no entry): a check that went to
     * staff is then settled, and an approved check was revoked later. Until
     * that read succeeds, the check's own result counts, so no second check
     * can start meanwhile. */
    idStepSettled?: boolean;
    /** The steps show the ID accepted: a person approved it (after the check
     * went to staff, or after the member asked a person to look again). */
    idStepApproved?: boolean;
  } = {}
): IdentityCheckView {
  if (!availability) return { kind: "manual", fallback: false };
  const automatic = availability.route === "automatic";
  const unavailable =
    automatic && (availability.reason === "paused" || availability.reason === "limit");
  const latest = availability.check ?? null;
  if (latest?.status === "started" && latest.session_url)
    return finished ? { kind: "checking" } : { kind: "frame", url: latest.session_url };
  // A person's approval is the answer to this member's check, whatever the
  // check itself still says.
  if (latest && idStepApproved) return { kind: "approved" };
  // Revocation wins over an approval the check recorded earlier.
  if (latest?.status === "approved" && !idStepSettled) return { kind: "approved" };
  // A person is still to decide: the member asked, or (staff final say) the
  // check went to staff and the steps do not show it settled.
  if (latest?.with_person || (latest?.status === "with_staff" && !idStepSettled))
    return { kind: "with_staff" };
  // A person may still be asked to look again: the decline stays on screen
  // instead of the camera route (tryAgain only opens a new automatic check).
  if (latest?.status === "declined" && !latest.asked_at && (!tryAgain || !automatic)) {
    const canAsk = latest.can_ask_person === true;
    const reason =
      DECLINE_REASONS.find((known) => known === latest.decline_reason) ?? "not_confirmed";
    if (automatic || canAsk)
      return {
        kind: "declined",
        checkId: latest.id,
        reason,
        // Another attempt with a banned or already verified ID number is
        // declined again (and paid for): the member contacts support instead.
        canRetry: automatic && !unavailable && reason !== "identity_blocked",
        canAsk,
        askBy: canAsk ? (latest.ask_person_until ?? null) : null,
      };
  }
  if (unavailable) return { kind: "unavailable" };
  if (automatic) return { kind: "start" };
  return {
    kind: "manual",
    fallback: availability.reason === "paused" || availability.reason === "limit",
  };
}

/** True while the page should ask again for the result. */
export function identityCheckWaiting(view: IdentityCheckView | null) {
  return view?.kind === "frame" || view?.kind === "checking";
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "25 November", in South African time; empty for an unreadable date. */
export function formatAskByDate(value: string | null): string {
  const time = value ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) return "";
  const sast = new Date(time + 2 * 60 * 60 * 1000);
  return `${sast.getUTCDate()} ${MONTHS[sast.getUTCMonth()]}`;
}

/** How often the page asks for the result while it waits: 4 times a minute,
 * well under the 30 a minute the status routes allow. */
export const IDENTITY_CHECK_POLL_MS = 15_000;

/** The page stops asking by itself after 30 minutes of waiting and offers
 * "Check again" (a result normally arrives within a minute). */
export const IDENTITY_CHECK_POLL_LIMIT_MS = 30 * 60_000;
