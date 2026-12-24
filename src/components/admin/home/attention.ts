import { staffHoldsCapability, type CapabilityHolder } from "@/lib/auth/staff-capability";
import type { Capability } from "@/lib/auth/roles";
import type { StaffDashboard, StaffTask } from "@/lib/services/staff-dashboard";

/**
 * What on the staff home needs a person now, most urgent first, and which
 * figures could not be read. Each rule says which capabilities its page asks
 * for, so access follows what a person may open, never where (or whether) the
 * page sits in the menu. Queue items someone has already claimed are left out:
 * the viewer's own are one item, other people's are `heldByOtherStaff`.
 */

/** The viewer, as `requireStaff` returns them. */
export type AttentionViewer = CapabilityHolder;

export type AttentionItem = {
  key: string;
  /** Short plural-aware phrase, e.g. "3 reports past their deadline". */
  label: string;
  count: number;
  href: string;
  /** "urgent" is late, failing or broken; "work" is a normal queue with items in it. */
  severity: "urgent" | "work";
};

/** An item waiting longer than this is called out as old. */
const STALE_AFTER_MS = 48 * 3_600_000;

/** Server-rendered per request, so reading the clock here is deterministic for the response. */
function isOlderThan(iso: string, ms: number): boolean {
  return Date.now() - new Date(iso).getTime() > ms;
}

export function isStale(iso: string | null | undefined): boolean {
  return Boolean(iso && isOlderThan(iso, STALE_AFTER_MS));
}

/** The expiry scheduler runs every few minutes; 15 minutes of silence means it stopped. */
export function expiryJobStale(platform: NonNullable<StaffDashboard["platform"]>): boolean {
  return !platform.expiry_last_run || isOlderThan(platform.expiry_last_run, 15 * 60_000);
}

function phrase(count: number, one: string, many: string): string {
  return `${new Intl.NumberFormat("en-ZA").format(count)} ${count === 1 ? one : many}`;
}

type AttentionRule = {
  key: string;
  /** What the page's guard asks for (and any more the figure itself takes). */
  needs: readonly Capability[];
  /** The home shows these figures to admins only, though others can open the page. */
  adminOnly?: boolean;
  /** The figure; anything but a number when it could not be read. */
  count: (dashboard: StaffDashboard) => number | false | null | undefined;
  /** Nothing supplies this figure yet, so its absence is not a failed read. */
  optional?: boolean;
  /** The words after the number, for one and for several. */
  one: string;
  many: string;
  /** The whole text, when a number would say nothing. */
  text?: string;
  href: string;
  severity: AttentionItem["severity"];
  /** What the banner calls the figure when it could not be read. */
  section: string;
};

const QUEUE: readonly Capability[] = ["queue:view"];
const MONEY: readonly Capability[] = ["payments:view"];
const OPERATIONS = {
  needs: ["audit:view"],
  adminOnly: true,
  href: "/admin/operations",
  section: "Operations health",
} as const satisfies Partial<AttentionRule>;

/** Late items, never more than nobody has claimed: how many of the late ones
 * are claimed is not known. They are part of the queue's open items, listed too. */
const lateAndFree = (queue: { breached: number; claimed: number }, open: number) =>
  Math.min(queue.breached, Math.max(0, open - queue.claimed));

const taskCount = (task: StaffTask) => (dashboard: StaffDashboard) => dashboard.tasks?.[task];

/** Late, failing or broken first; then normal work, in the order it is usually picked up. */
export const ATTENTION_RULES: readonly AttentionRule[] = [
  {
    key: "reports-breached",
    needs: QUEUE,
    count: ({ queues: { reports } }) => reports && lateAndFree(reports, reports.open),
    one: "report past its deadline",
    many: "reports past their deadline",
    href: "/admin/reports",
    severity: "urgent",
    section: "Reports",
  },
  {
    key: "business-breached",
    needs: QUEUE,
    count: ({ queues: { business_kyc: business } }) =>
      business && lateAndFree(business, business.pending),
    one: "business check past 24 hours",
    many: "business checks past 24 hours",
    href: "/admin/business-verification",
    severity: "urgent",
    section: "Business checks",
  },
  {
    key: "dsar-overdue",
    needs: ["dsar:manage"],
    count: (d) => d.dsar?.overdue,
    one: "data request overdue",
    many: "data requests overdue",
    href: "/admin/dsar?view=overdue",
    severity: "urgent",
    section: "Data requests",
  },
  {
    key: "escalations-expiring",
    needs: ["decision:approve"],
    count: (d) => d.decisions?.expiring_24h,
    one: "escalation expires within 24 hours",
    many: "escalations expire within 24 hours",
    href: "/admin/governance/escalations",
    severity: "urgent",
    section: "Escalations",
  },
  {
    key: "emergency",
    needs: ["enforcement:execute"],
    count: (d) => d.restrictions?.emergency,
    one: "emergency suspension to review",
    many: "emergency suspensions to review",
    href: "/admin/governance/enforcement",
    severity: "urgent",
    section: "Restrictions",
  },
  {
    key: "failed-executions",
    needs: ["audit:view"],
    adminOnly: true,
    count: (d) => d.decisions?.failed_executions,
    optional: true,
    one: "approved decision did not apply",
    many: "approved decisions did not apply",
    href: "/admin/operations",
    severity: "urgent",
    section: "Operations health",
  },
  {
    key: "payments-not-delivered",
    needs: MONEY,
    count: taskCount("payments_not_delivered"),
    one: "payment paid but not delivered",
    many: "payments paid but not delivered",
    href: "/admin/payments?status=needs_attention",
    severity: "urgent",
    section: "Payments and refunds",
  },
  {
    key: "refunds-failed",
    needs: MONEY,
    count: taskCount("refunds_failed"),
    one: "refund that did not go through",
    many: "refunds that did not go through",
    href: "/admin/payments#refunds",
    severity: "urgent",
    section: "Payments and refunds",
  },
  {
    ...OPERATIONS,
    key: "incidents-critical",
    count: (d) => d.platform?.incidents_critical,
    one: "critical incident open",
    many: "critical incidents open",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "jobs-dead",
    count: (d) => d.platform?.jobs_dead,
    one: "stuck job",
    many: "stuck jobs",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "emails-stuck",
    count: (d) => d.platform?.emails_stuck,
    one: "stuck email",
    many: "stuck emails",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "notices-stuck",
    count: (d) => d.platform?.notices_stuck,
    one: "stuck privacy notice",
    many: "stuck privacy notices",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "deletions-stuck",
    count: ({ retention }) =>
      retention && retention.deletions_stuck - (retention.deletions_held ?? 0),
    one: "stuck deletion",
    many: "stuck deletions",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "evidence-overdue",
    count: (d) => d.retention?.evidence_overdue,
    one: "evidence file past its purge date",
    many: "evidence files past their purge date",
    severity: "urgent",
  },
  {
    ...OPERATIONS,
    key: "expiry-job",
    count: (d) => d.platform && Number(expiryJobStale(d.platform)),
    one: "",
    many: "",
    text: "Expiry job has stopped running",
    severity: "urgent",
  },

  {
    key: "holding",
    needs: [],
    count: (d) => d.shift?.claims.length,
    one: "item you are holding",
    many: "items you are holding",
    href: "/admin#home-shift",
    severity: "work",
    section: "Your items",
  },
  {
    key: "kyc",
    needs: QUEUE,
    count: ({ queues: { kyc } }) => kyc && kyc.pending - kyc.claimed,
    // Counted per person: one person's check has an ID part and a selfie part.
    one: "person waiting for an ID check",
    many: "people waiting for an ID check",
    href: "/admin/verification",
    severity: "work",
    section: "ID checks",
  },
  {
    key: "business-checks",
    needs: QUEUE,
    count: ({ queues: { business_kyc: business } }) =>
      business && business.pending - business.claimed,
    one: "open business check",
    many: "open business checks",
    href: "/admin/business-verification",
    severity: "work",
    section: "Business checks",
  },
  {
    key: "reports",
    needs: QUEUE,
    // The late reports above are among these: the total stays exact.
    count: ({ queues: { reports } }) => reports && reports.open - reports.claimed,
    one: "open report",
    many: "open reports",
    href: "/admin/reports",
    severity: "work",
    section: "Reports",
  },
  {
    key: "content",
    needs: QUEUE,
    count: ({ queues: { content } }) => content && content.pending - content.claimed,
    one: "content item to review",
    many: "content items to review",
    href: "/admin/moderation",
    severity: "work",
    section: "Posts to review",
  },
  {
    key: "support",
    needs: [],
    count: (d) => d.queues.support?.new,
    one: "new support request",
    many: "new support requests",
    href: "/admin/support",
    severity: "work",
    section: "Support inbox",
  },
  {
    key: "refunds-to-approve",
    needs: MONEY,
    count: taskCount("refunds_to_approve"),
    one: "refund waiting for approval",
    many: "refunds waiting for approval",
    href: "/admin/payments?status=awaiting_approval",
    severity: "work",
    section: "Payments and refunds",
  },
  {
    key: "transfers-to-confirm",
    needs: MONEY,
    count: taskCount("transfers_to_confirm"),
    one: "bank transfer to confirm",
    many: "bank transfers to confirm",
    href: "/admin/payments",
    severity: "work",
    section: "Payments and refunds",
  },
  {
    key: "transfers-expired",
    needs: MONEY,
    count: taskCount("transfers_expired"),
    one: "expired bank transfer to follow up",
    many: "expired bank transfers to follow up",
    href: "/admin/payments",
    severity: "work",
    section: "Payments and refunds",
  },
  {
    key: "package-invoices",
    needs: MONEY,
    count: taskCount("package_invoices"),
    one: "package invoice request",
    many: "package invoice requests",
    href: "/admin/payments",
    severity: "work",
    section: "Payments and refunds",
  },
  {
    key: "payment-problems",
    needs: ["audit:view", "payments:view"],
    count: taskCount("payment_problems"),
    one: "payment problem in the past 7 days",
    many: "payment problems in the past 7 days",
    href: "/admin/operations",
    severity: "work",
    section: "Payments and refunds",
  },
  {
    key: "package-problems",
    needs: MONEY,
    count: taskCount("package_problems"),
    one: "package with a problem",
    many: "packages with a problem",
    href: "/admin/packages",
    severity: "work",
    section: "Packages",
  },
  {
    key: "escalations",
    needs: ["decision:approve"],
    count: ({ decisions }) =>
      decisions &&
      decisions.escalated !== null &&
      decisions.escalated + (decisions.pending_approval ?? 0) - decisions.expiring_24h,
    one: "escalation waiting",
    many: "escalations waiting",
    href: "/admin/governance/escalations",
    severity: "work",
    section: "Escalations",
  },
  {
    key: "appeals",
    needs: ["appeal:decide"],
    count: (d) => d.decisions?.appeals_open,
    one: "appeal to decide",
    many: "appeals to decide",
    href: "/admin/governance/appeals",
    severity: "work",
    section: "Appeals",
  },
  {
    key: "role-changes",
    needs: ["role:review"],
    count: (d) => d.decisions?.role_changes_pending,
    one: "staff role change waiting for approval",
    many: "staff role changes waiting for approval",
    href: "/admin/governance/roles",
    severity: "work",
    section: "Staff role changes",
  },
  {
    key: "dsar-open",
    needs: ["dsar:manage"],
    // The overdue ones are listed above.
    count: ({ dsar }) => dsar && dsar.open - dsar.overdue,
    one: "open data request",
    many: "open data requests",
    href: "/admin/dsar",
    severity: "work",
    section: "Data requests",
  },
  {
    ...OPERATIONS,
    key: "incidents",
    count: ({ platform }) => platform && platform.incidents_open - platform.incidents_critical,
    one: "incident warning open",
    many: "incident warnings open",
    severity: "work",
  },
  {
    key: "registrations",
    needs: ["organisations:manage"],
    count: taskCount("registrations"),
    one: "organisation registration to decide",
    many: "organisation registrations to decide",
    href: "/admin/organisations",
    severity: "work",
    section: "Organisations",
  },
  {
    key: "partners-to-activate",
    needs: ["partners:manage"],
    count: taskCount("partners_to_activate"),
    one: "partner to activate",
    many: "partners to activate",
    href: "/admin/partners",
    severity: "work",
    section: "Partners",
  },
  {
    key: "partner-payouts",
    needs: ["partners:manage"],
    count: taskCount("partner_payouts"),
    one: "partner payout due",
    many: "partner payouts due",
    href: "/admin/partners",
    severity: "work",
    section: "Partners",
  },
  {
    key: "social-take-down",
    needs: ["social:share"],
    count: taskCount("social_take_down"),
    one: "shared post to take down",
    many: "shared posts to take down",
    href: "/admin/social-sharing",
    severity: "work",
    section: "Social sharing",
  },
];

function rulesFor(viewer: AttentionViewer): AttentionRule[] {
  return ATTENTION_RULES.filter(
    (rule) =>
      (!rule.adminOnly || viewer.role === "admin") &&
      rule.needs.every((capability) => staffHoldsCapability(viewer, capability))
  );
}

export function attentionItems(
  dashboard: StaffDashboard,
  viewer: AttentionViewer
): AttentionItem[] {
  return rulesFor(viewer).flatMap((rule) => {
    const count = rule.count(dashboard);
    if (typeof count !== "number" || count <= 0) return [];
    const label = rule.text ?? phrase(count, rule.one, rule.many);
    return [{ key: rule.key, count, label, href: rule.href, severity: rule.severity }];
  });
}

/**
 * The parts of the viewer's work whose figure is missing, whether the read
 * failed or never happened. While there is one, the home cannot say "All clear".
 */
export function unreadSections(dashboard: StaffDashboard, viewer: AttentionViewer): string[] {
  const unread = rulesFor(viewer).filter(
    (rule) => !rule.optional && typeof rule.count(dashboard) !== "number"
  );
  return [...new Set(unread.map((rule) => rule.section))];
}

/** Open queue items that other staff are working on right now. */
export function heldByOtherStaff({ queues, shift }: StaffDashboard): number {
  return (["reports", "kyc", "content", "business_kyc"] as const).reduce((sum, queue) => {
    const mine = shift?.claims.filter((claim) => claim.queue === queue).length ?? 0;
    return sum + Math.max(0, (queues[queue]?.claimed ?? 0) - mine);
  }, 0);
}
