import type { AuditLogEntry } from "@/lib/utils/admin-queries";
import { formatDate } from "@/lib/utils/format";

const TARGET_TYPE_LABELS: Record<string, string> = {
  post: "Post",
  report: "Report",
  case: "Verification case",
  organisation: "Organisation",
  partner: "Partner",
  account: "Account",
  feature_flag: "Feature flag",
  payment: "Payment",
  setting: "Setting",
  support_ticket: "Support message",
  member_invitation: "Member invitation",
  phone_number: "Phone number",
  cost_alarm: "Usage alert",
  organisation_registration: "Institution registration",
};

/** "case" -> "Verification case": what an audit row acted on, in words. */
export function auditTargetTypeLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  return (
    TARGET_TYPE_LABELS[type] ??
    type.replace(/_/g, " ").replace(/^\w/, (first) => first.toUpperCase())
  );
}

/** The row's target name, or "Verification case 1a2b3c4d" when it has none. */
export function auditTargetName(
  entry: Pick<AuditLogEntry, "target_type" | "target_id" | "target_label">
) {
  if (entry.target_label) return entry.target_label;
  if (!entry.target_id) return null;
  return `${auditTargetTypeLabel(entry.target_type) ?? "Item"} ${entry.target_id.slice(0, 8)}`;
}

/**
 * The longest time one group may cover, from its first to its last record. It
 * matches how long a two-step confirmation lasts for opening ID evidence, so a
 * line stands for one sitting and never for separate visits to the same case.
 */
const GROUP_WINDOW_MS = 15 * 60 * 1000;

/**
 * The only actions that may be grouped: looking at the same thing again. Every
 * other action keeps a line each, also one added later: an outcome must be easy
 * to notice, and some rows (an organisation's applicants, two edits of one post)
 * are about different things the log does not name.
 */
const REPEATED_VIEWS: ReadonlySet<string> = new Set(["evidence_read", "account_looked_up"]);

export interface AuditGroup {
  /** Every row of the run, newest first as in the log; one row when nothing repeats. */
  entries: [AuditLogEntry, ...AuditLogEntry[]];
  /** The run touches an edge of this page that has a neighbour, so more of it
   * may be there and its count is not a complete total. */
  mayContinue: boolean;
}

function canRepeat(entry: AuditLogEntry): boolean {
  return (
    REPEATED_VIEWS.has(entry.action) &&
    // Two unknown people or subjects are not known to be the same one.
    Boolean(entry.actor_id && entry.target_id) &&
    entry.previous_value == null &&
    entry.new_value == null
  );
}

function repeats(group: AuditGroup, entry: AuditLogEntry): boolean {
  const newest = group.entries[0];
  const previous = group.entries[group.entries.length - 1];
  const time = Date.parse(entry.created_at);
  return (
    canRepeat(newest) &&
    canRepeat(entry) &&
    newest.action === entry.action &&
    newest.actor_id === entry.actor_id &&
    newest.target_type === entry.target_type &&
    newest.target_id === entry.target_id &&
    (newest.reason || null) === (entry.reason || null) &&
    // An unreadable time compares false, which keeps the row apart.
    time <= Date.parse(previous.created_at) &&
    Date.parse(newest.created_at) - time <= GROUP_WINDOW_MS
  );
}

/**
 * Joins neighbouring views of the same thing (same person, action, subject and
 * reason, within 15 minutes) into one line, so one look at an ID does not
 * push every other entry off the page. For display only: every row stays in its
 * group, in the log's own order.
 */
export function groupAuditEntries(
  entries: readonly AuditLogEntry[],
  { hasNewer = false, hasOlder = false }: { hasNewer?: boolean; hasOlder?: boolean } = {}
): AuditGroup[] {
  const groups: AuditGroup[] = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last && repeats(last, entry)) last.entries.push(entry);
    else groups.push({ entries: [entry], mayContinue: false });
  }
  if (hasNewer && groups.length) groups[0].mayContinue = true;
  if (hasOlder && groups.length) groups[groups.length - 1].mayContinue = true;
  return groups;
}

/** The exact South African time of a record: "19 Feb 2026, 14:30:05". */
export function auditTime(createdAt: string): string {
  const date = new Date(createdAt);
  const time = date.toLocaleTimeString("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZone: "Africa/Johannesburg",
  });
  return `${formatDate(date)}, ${time}`;
}
