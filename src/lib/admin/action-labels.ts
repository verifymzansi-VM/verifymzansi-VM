/**
 * Labels for the "Actions Today" counts on the area pages. The keys are the
 * database's action kinds; the wording matches the activity feed.
 */
const TODAY_ACTION_LABELS: Record<string, string> = {
  approve: "Content approved",
  reject: "Content rejected",
  dismiss: "Report dismissed",
  resolve: "Report resolved",
};

/** Audit log actions whose plain words differ from their key. */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  evidence_read: "ID evidence opened",
  account_looked_up: "Account looked up",
  post_self_approved: "Own post approved",
  queue_released_by_staff: "Claim released",
  queue_reassigned: "Claim passed on",
  privacy_erasure_ordered: "Account erasure ordered",
  privacy_credit_recorded: "Closure credit recorded",
  privacy_no_credit_due: "No closure credit due",
  feature_flag_updated: "Feature switch changed",
};

/**
 * An audit log action in plain words (plan B3, owner cut 4): a reviewed label
 * where the key reads badly, otherwise the key's own words ("decision_approved"
 * reads "Decision approved").
 */
export function auditActionLabel(action: string): string {
  if (Object.hasOwn(AUDIT_ACTION_LABELS, action)) return AUDIT_ACTION_LABELS[action];
  const words = action.replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Other action";
}

/** A readable label for an action kind; an unknown kind never shows its raw key. */
export function actionTodayLabel(action: string): string {
  return Object.hasOwn(TODAY_ACTION_LABELS, action) ? TODAY_ACTION_LABELS[action] : "Other action";
}
