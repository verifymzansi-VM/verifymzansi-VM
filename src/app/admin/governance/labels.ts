/** Governance codes in plain words, for the Escalations and Appeals pages. */
const LABELS: Record<string, string> = {
  // What a decision does
  account_ban: "Ban the account",
  account_suspend: "Suspend the account",
  account_warning: "Warning",
  content_removal: "Hide the content",
  restrict_account: "Restrict the account",
  approve_override: "Approve by override",
  // What it is about
  kyc: "ID check",
  business: "Business check",
  // Where it stands, and what happened to it
  pending_approval: "Waiting for approval",
  under_review: "Being reviewed",
  partially_overturned: "Suspension shortened",
  overridden: "Overturned",
  approve: "Approved",
  reject: "Rejected",
  withdraw: "Withdrawn",
  escalate: "Escalated",
};

/** A code's label; one without a label shows its own words ("expired" reads "Expired"). */
export function governanceLabel(code: string): string {
  if (Object.hasOwn(LABELS, code)) return LABELS[code];
  const words = code.replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Other";
}

/** The start of an ID, or a dash when there is none. */
export function shortId(id: string | null | undefined, length = 8): string {
  return id ? `${id.slice(0, length)}…` : "—";
}

/** What a timeline event recorded, one line for each fact. */
export function timelineLines(detail: unknown): string[] {
  if (typeof detail !== "object" || detail === null) return detail ? [String(detail)] : [];
  return Object.entries(detail).flatMap(([key, value]) => {
    if (typeof value !== "string" && typeof value !== "number") return [];
    if (key === "actor_id") return [`By ${shortId(String(value))}`];
    if (key === "action") return [`Action: ${governanceLabel(String(value))}`];
    return [`${governanceLabel(key)}: ${value}`];
  });
}
