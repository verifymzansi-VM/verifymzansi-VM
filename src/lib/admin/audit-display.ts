import type { AuditLogEntry } from "@/lib/utils/admin-queries";

const TARGET_TYPE_LABELS: Record<string, string> = {
  post: "Post",
  report: "Report",
  case: "Verification case",
  organisation: "Organisation",
  partner: "Partner",
  account: "Account",
  feature_flag: "Feature flag",
  payment: "Payment",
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

export interface AuditGroup {
  /** The newest row of the run, shown for the whole group. */
  entry: AuditLogEntry;
  /** How many rows in a row were the same. */
  count: number;
}

/**
 * Collapses a run of identical rows (same person, action and target, with no
 * reason or values) into one, so 25 "ID evidence opened" views do not push
 * every other entry off the page. Rows with a reason or a change stay single.
 */
export function groupAuditEntries(entries: readonly AuditLogEntry[]): AuditGroup[] {
  const groups: AuditGroup[] = [];
  const plain = (entry: AuditLogEntry) =>
    !entry.reason && entry.previous_value == null && entry.new_value == null;
  for (const entry of entries) {
    const last = groups.at(-1);
    if (
      last &&
      plain(entry) &&
      plain(last.entry) &&
      last.entry.action === entry.action &&
      last.entry.actor_id === entry.actor_id &&
      last.entry.target_type === entry.target_type &&
      last.entry.target_id === entry.target_id
    ) {
      last.count += 1;
      continue;
    }
    groups.push({ entry, count: 1 });
  }
  return groups;
}
