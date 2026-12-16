import { viewingPhone } from "./seen";
/**
 * One status per business check (CIPC registered, Viewed by VerifyMzansi),
 * shared by the verification hub, the dashboard "Your badges" card and the
 * business verification page so all three always agree. Pure: no reads.
 */

export type BusinessCheckKind = "cipc" | "seen";

/** The owner's case fields this needs (from get_my_frontend_business_review_state). */
export type CheckCase = {
  kind: "cipc" | "cipc_link" | "seen";
  status: string;
  route?: string | null;
  reasonCode: string | null;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string | null;
  callerPhone?: string | null;
  reported?: boolean;
  seenMethod?: string | null;
  proposedFor?: string | null;
  needsDocuments?: boolean;
  seenScheduledFor?: string | null;
  representative?: { emailVerified: boolean } | null;
};

/** The current badges (stickers) on the business. */
export type CheckStickers = {
  idReviewed: boolean;
  cipc: { verifiedAt: string; expiresAt: string | null } | null;
  seen: { verifiedAt: string; expiresAt: string | null; method?: string | null } | null;
};

export type CheckState =
  | "done"
  | "in_review"
  | "needs_you"
  | "not_approved"
  | "removed"
  | "expired"
  | "paused"
  | "cancelled"
  | "not_started"
  | "locked";

export type CheckStatus = {
  state: CheckState;
  /** The badge shows on the business right now. */
  earned: boolean;
  checkedAt: string | null;
  /** When the current badge, or the last approved one, ends. */
  expiresAt: string | null;
  /** Earned and ending within the renewal window. */
  renewSoon: boolean;
  /** A CIPC badge that came from linking: it renews with the main company profile. */
  linked: boolean;
  method: "video" | "visit" | null;
  /** A booked Seen check. */
  callerPhone?: string | null;
  reported?: boolean;
  scheduledFor: string | null;
  /** When the open request was sent. */
  submittedAt: string | null;
  /** Waiting for the owner to confirm their work email (representative route). */
  workEmail: boolean;
  proposedFor?: string | null;
  needsDocuments?: boolean;
  /** Owner-facing reason for the last decision, if any. */
  reason: string | null;
  /** The note our team wrote with that decision, if any. */
  note: string | null;
};

/** Renewal opens 60 days before a badge ends. */
const RENEW_WINDOW_MS = 60 * 86_400_000;

/** Owner-facing text for decision reason codes. "other" shows the team's note. */
const CHECK_REASONS: Record<string, string> = {
  not_in_business: "CIPC doesn't show the company as In Business.",
  owner_not_director:
    "We couldn't confirm you as a director. Use the company representative option.",
  document_not_cipc: "The file wasn't a CIPC document.",
  document_altered: "The document looked edited. Download a fresh copy from CIPC.",
  details_mismatch: "The details didn't match CIPC's records.",
  conflict_other_owner: "Another account already holds this company's badge. Contact support.",
  unreadable: "We couldn't read the file. Download a fresh copy from CIPC.",
  ownership_changed: "The business changed owner.",
  source_revoked: "The company's main profile lost its CIPC badge, so this linked profile did too.",
  no_reply: "We closed the request because we didn't hear back in 30 days.",
  visit_not_confirmed:
    "We couldn't confirm the business on the visit or video call. You can book a new check when you're ready.",
};

/** Known codes only; for "other" (or an unknown code) the team's note says why. */
function reasonText(code: string | null): string | null {
  return code && code !== "other" ? (CHECK_REASONS[code] ?? null) : null;
}

function casesOf(cases: readonly CheckCase[], kind: BusinessCheckKind) {
  return cases
    .filter((c) => (kind === "seen" ? c.kind === "seen" : c.kind !== "seen"))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * The status of one check, from the business's current badges and the
 * owner's own cases. Uses the newest case of that kind; the expiry of an
 * ended badge comes from the newest approved case.
 */
export function deriveCheckStatus(
  stickers: CheckStickers,
  cases: readonly CheckCase[],
  kind: BusinessCheckKind,
  now: number = Date.now()
): CheckStatus {
  const mine = casesOf(cases, kind);
  const newest = mine[0];
  const lastApproved = mine.find((c) => c.status === "approved");
  const sticker = kind === "cipc" ? stickers.cipc : stickers.seen;
  const stickerMethod = kind === "seen" ? (stickers.seen?.method ?? null) : null;
  const base: CheckStatus = {
    state: "not_started",
    earned: Boolean(sticker),
    checkedAt: sticker?.verifiedAt ?? null,
    expiresAt: sticker?.expiresAt ?? lastApproved?.expiresAt ?? null,
    renewSoon: false,
    linked: Boolean(sticker) && lastApproved?.kind === "cipc_link",
    method:
      stickerMethod === "video" || stickerMethod === "visit"
        ? stickerMethod
        : newest?.seenMethod === "video" || newest?.seenMethod === "visit"
          ? newest.seenMethod
          : null,
    scheduledFor: null,
    submittedAt: null,
    workEmail: false,
    reason: null,
    note: null,
  };

  if (newest && (newest.status === "pending" || newest.status === "info_requested")) {
    const workEmail =
      newest.status === "pending" &&
      newest.route === "representative" &&
      newest.representative?.emailVerified !== true;
    return {
      ...base,
      reported: newest.reported,
      proposedFor: newest.proposedFor,
      needsDocuments: newest.needsDocuments,
      state:
        newest.status === "info_requested" ||
        newest.proposedFor ||
        newest.needsDocuments ||
        workEmail
          ? "needs_you"
          : "in_review",
      linked: newest.kind === "cipc_link" || base.linked,
      ...(newest.seenMethod === "video" && newest.callerPhone
        ? { callerPhone: newest.callerPhone }
        : {}),
      scheduledFor: newest.seenScheduledFor ?? null,
      submittedAt: newest.createdAt,
      workEmail,
    };
  }

  if (sticker) {
    const ends = sticker.expiresAt ? Date.parse(sticker.expiresAt) : NaN;
    return {
      ...base,
      state: "done",
      renewSoon: Number.isFinite(ends) && ends - now < RENEW_WINDOW_MS,
    };
  }

  if (newest?.status === "approved") {
    const ends = newest.expiresAt ? Date.parse(newest.expiresAt) : NaN;
    if (Number.isFinite(ends) && ends <= now)
      return { ...base, state: "expired", expiresAt: newest.expiresAt };
    if (kind === "seen" && stickers.idReviewed) return { ...base, state: "not_started" };
    // Approved and not ended, yet no badge: it is held back until the
    // owner's ID is reviewed again.
    return { ...base, state: "paused", expiresAt: newest.expiresAt };
  }

  if (!stickers.idReviewed) return { ...base, state: "locked" };

  if (!newest) return base;
  const decided = {
    ...base,
    reason: reasonText(newest.reasonCode),
    note: newest.note?.trim() || null,
  };
  if (newest.status === "withdrawn" || newest.reasonCode === "no_reply")
    return { ...decided, state: "cancelled" };
  if (newest.status === "revoked") return { ...decided, state: "removed" };
  if (newest.status === "rejected") return { ...decided, state: "not_approved" };
  if (newest.status === "expired") return { ...decided, state: "expired" };
  return base;
}

export type CheckTone = "ok" | "warn" | "bad" | "muted";

/** Text chip for a status. Never colour alone: the label always says it. */
export function checkChip(status: CheckStatus): { label: string; tone: CheckTone } {
  switch (status.state) {
    case "done":
      return status.renewSoon && !status.linked
        ? { label: "Renew soon", tone: "warn" }
        : { label: "Done", tone: "ok" };
    case "in_review":
      return { label: "In review", tone: "warn" };
    case "needs_you":
      return { label: "Needs you", tone: "bad" };
    case "not_approved":
      return { label: "Not approved", tone: "bad" };
    case "removed":
      return { label: "Removed", tone: "bad" };
    case "expired":
      return { label: "Expired", tone: "bad" };
    case "paused":
      return { label: "Paused", tone: "warn" };
    case "cancelled":
      return { label: "Cancelled", tone: "muted" };
    case "locked":
    case "not_started":
      return { label: "Not yet", tone: "muted" };
  }
}

/** Dates in South African time, whatever the browser's time zone. */
export function formatCheckDate(iso: string | null, withTime = false): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: withTime ? undefined : "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Africa/Johannesburg",
  });
}

/** One plain line under a check: what happened, or what comes next. */
export function checkDetail(kind: BusinessCheckKind, status: CheckStatus): string {
  switch (status.state) {
    case "done": {
      const parts = [`Checked ${formatCheckDate(status.checkedAt)}`];
      if (status.linked) parts.push("linked to a verified company on your account");
      else if (status.renewSoon && status.expiresAt)
        parts.push(`renew by ${formatCheckDate(status.expiresAt)}`);
      return parts.join(" · ");
    }
    case "in_review":
      if (kind === "seen" && status.reported) return "Viewing complete · waiting for a decision";
      if (kind === "seen")
        return status.scheduledFor
          ? `${status.method === "visit" ? "Visit" : "Video call"} booked for ${formatCheckDate(status.scheduledFor, true)}` +
              (status.callerPhone
                ? " · VerifyMzansi will call from " + viewingPhone(status.callerPhone)
                : "")
          : "Waiting for confirmation of your requested hour";
      if (status.linked) return "We're confirming it's the same company";
      return `Sent ${formatCheckDate(status.submittedAt)} · usually 1 business day`;
    case "needs_you":
      if (status.needsDocuments) return "Please send fresh registration and ID documents";
      if (status.proposedFor)
        return "Review the proposed time for " + formatCheckDate(status.proposedFor, true);
      return status.workEmail
        ? "Confirm your work email to continue"
        : "Our team needs something from you";
    case "not_approved":
    case "removed":
    case "cancelled":
      return (
        status.reason ??
        status.note ??
        (status.state === "cancelled"
          ? "Cancelled. Start again when you're ready."
          : status.state === "removed"
            ? "This badge was removed."
            : "Your last request wasn't approved.")
      );
    case "expired":
      return status.expiresAt
        ? `Ended ${formatCheckDate(status.expiresAt)} · renew to get it back`
        : "Ended · renew to get it back";
    case "paused":
      return "Paused: your ID needs to be reviewed again";
    case "locked":
      return "Available once your ID is reviewed";
    case "not_started":
      return kind === "cipc"
        ? "Upload your CIPC document and ID"
        : "Book a short video call or visit";
  }
}

/** The one action on the hub for a check, or null when there is nothing to do yet. */
export function checkAction(status: CheckStatus): string | null {
  switch (status.state) {
    case "done":
      return status.renewSoon && !status.linked ? "Renew" : "View";
    case "in_review":
    case "paused":
      return "View";
    case "needs_you":
      return status.workEmail ? "Continue" : "Reply";
    case "expired":
      return "Renew";
    case "not_approved":
    case "removed":
    case "cancelled":
    case "not_started":
      return "Apply";
    case "locked":
      return null;
  }
}

/** Lower comes first: needs you, renew soon, in review, then the rest. */
export function checkPriority(status: CheckStatus): number {
  if (status.state === "needs_you") return 0;
  if ((status.state === "done" && status.renewSoon && !status.linked) || status.state === "expired")
    return 1;
  if (status.state === "in_review") return 2;
  if (status.state === "not_approved" || status.state === "removed" || status.state === "paused")
    return 3;
  return 4;
}

export type BusinessCheckSummary = {
  id: string;
  name: string;
  /** False while the post is not public (pending moderation, paused, expired, sold). */
  listing?: boolean;
  /** A tourism venue (a business posted under Tourism & Events). */
  tourism?: boolean;
  public: boolean;
  cipc: CheckStatus;
  seen: CheckStatus;
};

/** What GET /api/me/verification-summary returns. */
export type VerificationSummary = {
  /** The owner's ID reviewed badge, as the business checks see it; null with no business to read. */
  idReviewed: boolean | null;
  /** Businesses that can hold badges (not drafts, rejected, archived or being deleted). */
  total: number;
  /** Up to 10, needs-you, renew soon and in review first. */
  businesses: BusinessCheckSummary[];
};
