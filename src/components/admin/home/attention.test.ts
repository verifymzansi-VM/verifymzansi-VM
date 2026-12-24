import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as nav from "@/lib/admin/nav";
import { ROLE_CAPABILITIES } from "@/lib/auth/roles";
import { nativeCapabilityFor } from "@/lib/auth/native-capabilities";
import type { StaffDashboard } from "@/lib/services/staff-dashboard";
import type { StaffRole } from "@/types/enums";
import {
  ATTENTION_RULES,
  attentionItems,
  heldByOtherStaff,
  unreadSections,
  type AttentionViewer,
} from "./attention";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** A viewer as requireStaff returns them, with the database's capability names. */
const as = (role: StaffRole): AttentionViewer => ({
  role,
  assignedCapabilities: [...ROLE_CAPABILITIES[role]].map(nativeCapabilityFor),
});

const QUIET_TASKS = {
  payments_not_delivered: 0,
  refunds_to_approve: 0,
  refunds_failed: 0,
  payment_problems: 0,
  transfers_to_confirm: 0,
  transfers_expired: 0,
  package_invoices: 0,
  package_problems: 0,
  registrations: 0,
  partners_to_activate: 0,
  partner_payouts: 0,
  social_take_down: 0,
} satisfies NonNullable<StaffDashboard["tasks"]>;

/** Everything a role's home reads, all of it read and empty. */
function quiet(role: StaffRole): StaffDashboard {
  return {
    role,
    generated_at: "",
    queues: {
      reports: { open: 0, oldest_at: null, breached: 0, claimed: 0 },
      kyc: { pending: 0, oldest_at: null, high_risk: 0, claimed: 0 },
      content: { pending: 0, oldest_at: null, claimed: 0 },
      support: { new: 0, oldest_at: null },
      business_kyc: { pending: 0, oldest_at: null, breached: 0, claimed: 0 },
    },
    shift: { claims: [], escalations_open: 0, actions_today: 0 },
    ...(role === "moderator"
      ? {}
      : {
          decisions: {
            escalated: 0,
            expiring_24h: 0,
            oldest_at: null,
            role_changes_pending: 0,
            appeals_open: 0,
          },
          restrictions: { suspensions: 0, bans: 0, emergency: 0 },
          dsar: { open: 0, overdue: 0, due_7d: 0, next_due_at: null },
        }),
    ...(role === "admin"
      ? {
          platform: {
            incidents_open: 0,
            incidents_critical: 0,
            jobs_dead: 0,
            jobs_waiting: 0,
            emails_stuck: 0,
            notices_stuck: 0,
            expiry_last_run: minutesAgo(1),
            staff: { moderator: 1, governance_controller: 1, admin: 2 },
          },
          retention: { evidence_overdue: 0, deletions_stuck: 0, legal_holds: 0 },
          tasks: QUIET_TASKS,
        }
      : {}),
  };
}

/** The quiet dashboard with one section changed. */
function withChange(role: StaffRole, change: (d: StaffDashboard) => void): StaffDashboard {
  const dashboard = structuredClone(quiet(role));
  change(dashboard);
  return dashboard;
}

const labels = (d: StaffDashboard, role: StaffRole) =>
  attentionItems(d, as(role)).map((i) => i.label);

const claim = (queue: "reports" | "kyc" | "content" | "business_kyc", id = "a") => ({
  item_type: "report",
  item_id: id,
  queue,
  expires_at: minutesAgo(-10),
});

describe("attentionItems", () => {
  it.each(["moderator", "governance_controller", "admin"] as const)(
    "has nothing and misses nothing for a %s when every section was read and is empty",
    (role) => {
      expect(attentionItems(quiet(role), as(role))).toEqual([]);
      expect(unreadSections(quiet(role), as(role))).toEqual([]);
      expect(heldByOtherStaff(quiet(role))).toBe(0);
    }
  );

  // Kind of work → who sees it. Everyone else must not.
  const all = ["moderator", "governance_controller", "admin"] as const;
  const deciders = ["governance_controller", "admin"] as const;
  const admins = ["admin"] as const;
  type Kind = [
    string,
    readonly StaffRole[],
    (d: StaffDashboard, n: number) => void,
    string,
    string,
  ];
  const task =
    (key: keyof typeof QUIET_TASKS) =>
    (d: StaffDashboard, n: number): void => {
      d.tasks = { ...QUIET_TASKS, [key]: n };
    };
  const KINDS: Kind[] = [
    [
      "business checks",
      all,
      (d, n) => (d.queues.business_kyc!.pending = n),
      "1 open business check",
      "2 open business checks",
    ],
    [
      "late business checks",
      all,
      (d, n) => Object.assign(d.queues.business_kyc!, { pending: n, breached: n }),
      "1 business check past 24 hours",
      "2 business checks past 24 hours",
    ],
    [
      "ID checks",
      all,
      (d, n) => (d.queues.kyc!.pending = n),
      "1 person waiting for an ID check",
      "2 people waiting for an ID check",
    ],
    [
      "open data requests",
      deciders,
      (d, n) => (d.dsar!.open = n),
      "1 open data request",
      "2 open data requests",
    ],
    [
      "overdue data requests",
      deciders,
      (d, n) => ((d.dsar!.open = n), (d.dsar!.overdue = n)),
      "1 data request overdue",
      "2 data requests overdue",
    ],
    [
      "appeals",
      deciders,
      (d, n) => (d.decisions!.appeals_open = n),
      "1 appeal to decide",
      "2 appeals to decide",
    ],
    [
      "role changes",
      deciders,
      (d, n) => (d.decisions!.role_changes_pending = n),
      "1 staff role change waiting for approval",
      "2 staff role changes waiting for approval",
    ],
    [
      "stuck deletions",
      admins,
      (d, n) => (d.retention!.deletions_stuck = n),
      "1 stuck deletion",
      "2 stuck deletions",
    ],
    [
      "stuck emails",
      admins,
      (d, n) => (d.platform!.emails_stuck = n),
      "1 stuck email",
      "2 stuck emails",
    ],
    [
      "stuck notices",
      admins,
      (d, n) => (d.platform!.notices_stuck = n),
      "1 stuck privacy notice",
      "2 stuck privacy notices",
    ],
    [
      "incidents",
      admins,
      (d, n) => (d.platform!.incidents_open = n),
      "1 incident warning open",
      "2 incident warnings open",
    ],
    [
      "paid, not delivered",
      admins,
      task("payments_not_delivered"),
      "1 payment paid but not delivered",
      "2 payments paid but not delivered",
    ],
    [
      "refunds to approve",
      admins,
      task("refunds_to_approve"),
      "1 refund waiting for approval",
      "2 refunds waiting for approval",
    ],
    [
      "failed refunds",
      admins,
      task("refunds_failed"),
      "1 refund that did not go through",
      "2 refunds that did not go through",
    ],
    [
      "payment problems",
      admins,
      task("payment_problems"),
      "1 payment problem in the past 7 days",
      "2 payment problems in the past 7 days",
    ],
    [
      "bank transfers",
      admins,
      task("transfers_to_confirm"),
      "1 bank transfer to confirm",
      "2 bank transfers to confirm",
    ],
    [
      "expired bank transfers",
      admins,
      task("transfers_expired"),
      "1 expired bank transfer to follow up",
      "2 expired bank transfers to follow up",
    ],
    [
      "package invoices",
      admins,
      task("package_invoices"),
      "1 package invoice request",
      "2 package invoice requests",
    ],
    [
      "package problems",
      admins,
      task("package_problems"),
      "1 package with a problem",
      "2 packages with a problem",
    ],
    [
      "organisation registrations",
      admins,
      task("registrations"),
      "1 organisation registration to decide",
      "2 organisation registrations to decide",
    ],
    [
      "new partners",
      admins,
      task("partners_to_activate"),
      "1 partner to activate",
      "2 partners to activate",
    ],
    [
      "partner payouts",
      admins,
      task("partner_payouts"),
      "1 partner payout due",
      "2 partner payouts due",
    ],
    [
      "social posts to take down",
      admins,
      task("social_take_down"),
      "1 shared post to take down",
      "2 shared posts to take down",
    ],
  ];

  it.each(KINDS)("%s: listed for the right roles only, one or many", (...kind) => {
    const [, roles, change, one, many] = kind;
    for (const role of all) {
      // The figure is put on every role's dashboard, even one that never gets it.
      const forged = (n: number) =>
        withChange("admin", (d) => {
          d.role = role;
          change(d, n);
        });
      if (roles.includes(role)) {
        // A late item is also one of its queue's open ones, listed after it.
        expect(labels(forged(1), role)[0]).toBe(one);
        expect(labels(forged(2), role)[0]).toBe(many);
        const lines = kind[0] === "late business checks" ? 2 : 1;
        expect(labels(forged(2), role)).toHaveLength(lines);
      } else {
        expect(labels(forged(2), role)).toEqual([]);
      }
    }
  });

  it("lists urgent items first and leaves out work someone else has claimed", () => {
    const dashboard = withChange("moderator", (d) => {
      d.queues.reports = { open: 5, oldest_at: null, breached: 1, claimed: 2 };
      d.queues.kyc = { pending: 3, oldest_at: null, high_risk: 0, claimed: 3 };
      d.queues.support = { new: 1, oldest_at: null };
    });
    const items = attentionItems(dashboard, as("moderator"));
    expect(items.map((i) => i.label)).toEqual([
      "1 report past its deadline",
      "3 open reports",
      "1 new support request",
    ]);
    expect(items[0].severity).toBe("urgent");
    expect(heldByOtherStaff(dashboard)).toBe(5);
  });

  it("does not subtract breached reports from the unclaimed queue total", () => {
    const dashboard = withChange("moderator", (d) => {
      d.queues.reports = { open: 7, oldest_at: null, breached: 5, claimed: 1 };
    });
    expect(attentionItems(dashboard, as("moderator")).find((i) => i.key === "reports")?.count).toBe(
      6
    );
  });

  it("never lists more late items than nobody has claimed", () => {
    const dashboard = withChange("moderator", (d) => {
      d.queues.reports = { open: 2, oldest_at: null, breached: 2, claimed: 2 };
      d.queues.business_kyc = { pending: 3, oldest_at: null, breached: 2, claimed: 2 };
      d.shift!.claims = [claim("reports")];
    });
    expect(labels(dashboard, "moderator")).toEqual([
      "1 business check past 24 hours",
      "1 item you are holding",
      "1 open business check",
    ]);
    expect(heldByOtherStaff(dashboard)).toBe(3);
  });

  it("does not ask for work on deletions kept back on purpose", () => {
    const kept = (deletions_stuck: number, deletions_held: number) =>
      labels(
        withChange("admin", (d) =>
          Object.assign(d.retention!, { deletions_stuck, deletions_held })
        ),
        "admin"
      );
    expect(kept(2, 2)).toEqual([]);
    expect(kept(3, 2)).toEqual(["1 stuck deletion"]);
  });

  it("counts an item the viewer holds once: as held, not as waiting or with others", () => {
    const dashboard = withChange("moderator", (d) => {
      d.queues.reports = { open: 1, oldest_at: null, breached: 0, claimed: 1 };
      d.queues.business_kyc = { pending: 2, oldest_at: null, breached: 0, claimed: 1 };
      d.shift!.claims = [claim("reports")];
    });
    expect(labels(dashboard, "moderator")).toEqual([
      "1 item you are holding",
      "1 open business check",
    ]);
    expect(heldByOtherStaff(dashboard)).toBe(1);
  });

  it("does not list an overdue data request a second time as open", () => {
    const dashboard = withChange("governance_controller", (d) => {
      d.dsar = { open: 3, overdue: 1, due_7d: 1, next_due_at: null };
    });
    expect(labels(dashboard, "governance_controller")).toEqual([
      "1 data request overdue",
      "2 open data requests",
    ]);
  });

  it("flags the expiry job once it has been silent for 15 minutes", () => {
    const keys = (lastRun: string | null) =>
      attentionItems(
        withChange("admin", (d) => (d.platform!.expiry_last_run = lastRun)),
        as("admin")
      ).map((i) => i.key);
    expect(keys(minutesAgo(4))).not.toContain("expiry-job");
    expect(keys(minutesAgo(30))).toContain("expiry-job");
    expect(keys(null)).toContain("expiry-job");
  });
});

describe("access", () => {
  /** The capability the page's own guard asks for: null for any staff member. */
  function guardOf(href: string): string | null {
    const file = path.join(
      process.cwd(),
      "src/app",
      ...href.split(/[?#]/)[0].split("/").filter(Boolean),
      "page.tsx"
    );
    const match = fs.readFileSync(file, "utf8").match(/requireStaff\(\s*(?:"([^"]+)")?/);
    if (!match) throw new Error(`${href} has no guard`);
    return match[1] ?? null;
  }

  it.each(ATTENTION_RULES.map((rule) => [rule.key, rule] as const))(
    "%s asks for the capability its page's guard asks for",
    (_key, rule) => {
      const guard = guardOf(rule.href);
      if (guard) expect(rule.needs).toContain(guard);
    }
  );

  it("opens the failed refunds at their own list", () => {
    const dashboard = withChange("admin", (d) => {
      d.tasks = { ...QUIET_TASKS, refunds_failed: 3 };
    });
    expect(attentionItems(dashboard, as("admin")).map((i) => i.href)).toEqual([
      "/admin/payments#refunds",
    ]);
  });

  it("keeps an item whose page is not in the menu", () => {
    const dashboard = withChange("admin", (d) => {
      d.decisions!.appeals_open = 1;
      d.tasks = { ...QUIET_TASKS, refunds_to_approve: 1 };
    });
    const menu = vi.spyOn(nav, "navFor").mockReturnValue([]);
    const registry = nav.ADMIN_NAV as nav.NavItem[];
    const entries = registry.splice(0);
    try {
      expect(attentionItems(dashboard, as("admin")).map((i) => i.href)).toEqual([
        "/admin/payments?status=awaiting_approval",
        "/admin/governance/appeals",
      ]);
    } finally {
      registry.push(...entries);
      menu.mockRestore();
    }
  });

  it("follows the assigned capabilities, not the role's name", () => {
    const dashboard = withChange("admin", (d) => {
      d.tasks = { ...QUIET_TASKS, refunds_to_approve: 1, payment_problems: 1 };
      d.decisions!.appeals_open = 1;
    });
    const without: AttentionViewer = {
      role: "admin",
      assignedCapabilities: as("admin").assignedCapabilities!.filter((c) => c !== "payments:view"),
    };
    expect(attentionItems(dashboard, without).map((i) => i.key)).toEqual(["appeals"]);
    // Payment figures they may not see are not "could not be loaded" either.
    dashboard.tasks = null;
    expect(unreadSections(dashboard, without).join()).not.toMatch(/payment/i);
  });
});

describe("unreadSections", () => {
  const UNREAD: Array<[string, StaffRole, (d: StaffDashboard) => void, string]> = [
    ["reports", "moderator", (d) => (d.queues.reports = null), "Reports"],
    ["ID checks", "moderator", (d) => (d.queues.kyc = null), "ID checks"],
    ["posts", "moderator", (d) => (d.queues.content = null), "Posts to review"],
    ["support", "moderator", (d) => (d.queues.support = null), "Support inbox"],
    ["business checks", "moderator", (d) => (d.queues.business_kyc = null), "Business checks"],
    ["absent business", "moderator", (d) => delete d.queues.business_kyc, "Business checks"],
    ["own items", "moderator", (d) => (d.shift = null), "Your items"],
    ["restrictions", "governance_controller", (d) => (d.restrictions = null), "Restrictions"],
    ["data requests", "governance_controller", (d) => (d.dsar = null), "Data requests"],
    ["escalations", "governance_controller", (d) => (d.decisions!.escalated = null), "Escalations"],
    ["appeals", "governance_controller", (d) => delete d.decisions!.appeals_open, "Appeals"],
    [
      "role changes",
      "governance_controller",
      (d) => delete d.decisions!.role_changes_pending,
      "Staff role changes",
    ],
    ["platform", "admin", (d) => (d.platform = null), "Operations health"],
    ["missing platform", "admin", (d) => delete d.platform, "Operations health"],
    ["retention", "admin", (d) => (d.retention = null), "Operations health"],
    ["refunds", "admin", (d) => (d.tasks!.refunds_to_approve = null), "Payments and refunds"],
    ["a missing task", "admin", (d) => delete d.tasks!.partner_payouts, "Partners"],
  ];
  it.each(UNREAD)("names %s when it could not be read", (_name, role, change, label) => {
    const dashboard = withChange(role, change);
    expect(unreadSections(dashboard, as(role))).toEqual([label]);
    expect(attentionItems(dashboard, as(role))).toEqual([]);
  });

  it("names every section that depends on a failed decisions read", () => {
    const dashboard = withChange("governance_controller", (d) => (d.decisions = null));
    expect(unreadSections(dashboard, as("governance_controller"))).toEqual([
      "Escalations",
      "Appeals",
      "Staff role changes",
    ]);
  });

  it("does not tell a role about sections that are not theirs", () => {
    expect(unreadSections(quiet("moderator"), as("moderator"))).toEqual([]);
    expect(unreadSections(quiet("governance_controller"), as("governance_controller"))).toEqual([]);
  });
});
