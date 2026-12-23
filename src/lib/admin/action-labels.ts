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
  member_invitation_sent: "Member invited",
  member_invitation_renewed: "Member invitation renewed",
  member_invitation_withdrawn: "Member invitation withdrawn",
  identity_check_mode_changed: "ID check setting changed",
  signup_mode_changed: "Sign-up setting changed",
  support_ticket_status_changed: "Support message updated",
  social_share_posted: "Marked as shared on social media",
  social_share_removed: "Social media mark removed",
  phone_release_proposed: "Release of blocked phone number requested",
  phone_release_approved: "Blocked phone number released",
  verification_identity_accepted: "ID accepted",
  verification_returned: "ID sent back to the member",
  verification_rejected: "ID not accepted",
  business_check_approved: "Business check approved",
  business_check_rejected: "Business check not approved",
  business_check_ended: "Business check approval ended",
  post_hold_released: "Hidden post cleared",
  legal_hold_placed: "Legal hold placed",
  legal_hold_released: "Legal hold ended",
  fraud_hold_placed: "Fraud hold placed",
  fraud_hold_closed: "Fraud hold ended",
  cost_alarm_acknowledged: "Usage alert marked as seen",
  organisation_registration_refused: "Institution registration refused",
  organisation_note_added: "Staff note added",
  report_duplicate_flagged: "Two events flagged as the same",
  free_credit_given: "Free credit given",
  free_credit_extended: "Free credit extended",
  lost_days_added: "Lost days added",
  house_slot_granted: "House slot given",
  house_slot_extended: "House slot extended",
  house_slot_ended: "House slot ended",
  slot_limit_raised: "Slot limit raised",
  slot_limit_ended: "Raised slot limit ended",
  payment_package_invoice_prepared: "Package invoice prepared",
  payment_package_invoice_approved: "Package invoice approved",
  payment_package_invoice_declined: "Package invoice request declined",
  payment_refund_closed: "Refund closed",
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
