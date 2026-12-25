/**
 * What one account email in the Email history was about, in words: a readable
 * title, the post or business it named, what changed for a business check, and
 * where to see the details. Only fields the email history read returns are
 * used; each is optional because a database without update
 * 20261216180000_dashboard_reads_and_booking_days returns none of them.
 */
export type EmailHistoryMetadata = {
  template?: string;
  post_id?: string;
  post_title?: string;
  check_kind?: string;
  check_outcome?: string;
};

export type EmailHistoryDetail = {
  title: string;
  /** The post or business, then what changed, e.g. "Joe's Plumbing · Approved". */
  about?: string;
  href?: string;
};

const TITLES: Record<string, string> = {
  business_check_update: "Update about a business or badge review",
  post_expired: "Post ended",
  post_expiry_reminder: "Post ending soon",
  draft_deletion_warning: "Draft will be deleted",
  post_deleted: "Post deleted",
  post_sold: "Post marked sold",
  post_kept: "Post kept live",
  post_rejected: "Post not approved",
  post_changes_rejected: "Post changes not approved",
  event_ended: "Event ended",
  sticker_renewal_reminder: "Badge renewal reminder",
  payment_completed: "Payment received",
  payment_reversed: "Payment reversed",
  invoice_issued: "Invoice issued",
  enquiry_received: "New enquiry",
  identity_accepted: "Identity accepted",
  verification_returned: "Verification needs changes",
};

const CHECK_NAMES: Record<string, string> = {
  seen: "Viewed badge",
  cipc: "CIPC check",
  cipc_link: "CIPC check",
};

const OUTCOMES: Record<string, string> = {
  approved: "Approved",
  not_approved: "Not approved",
  removed: "Badge removed",
  message: "Message from our team",
  visit_booked: "Call or visit booked",
  visit_cancelled: "Call or visit cancelled",
};

function humanize(kind: string): string {
  const words = kind.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Account email";
}

export function emailHistoryDetail(metadata: EmailHistoryMetadata | undefined): EmailHistoryDetail {
  const kind = metadata?.template || "account_email";
  const isCheck = kind === "business_check_update";
  const checkName = metadata?.check_kind ? CHECK_NAMES[metadata.check_kind] : undefined;
  const title = isCheck && checkName ? `${checkName} update` : (TITLES[kind] ?? humanize(kind));
  const parts = [
    metadata?.post_title,
    isCheck && metadata?.check_outcome ? OUTCOMES[metadata.check_outcome] : undefined,
  ].filter((part): part is string => Boolean(part));
  const about = parts.length > 0 ? parts.join(" · ") : undefined;
  let href: string | undefined;
  if (metadata?.post_id) {
    href = isCheck
      ? `/dashboard/businesses/${metadata.post_id}/verification?check=${metadata.check_kind === "seen" ? "seen" : "cipc"}`
      : kind === "post_deleted"
        ? undefined
        : "/dashboard/listings";
  }
  return { title, ...(about ? { about } : {}), ...(href ? { href } : {}) };
}
