/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  enforcement: vi.fn(),
  privacy: vi.fn(),
  appeals: vi.fn(),
  roles: vi.fn(),
  health: vi.fn(),
  claims: vi.fn(),
  activity: vi.fn(),
  payments: vi.fn(),
  transfers: vi.fn(),
  expired: vi.fn(),
  refunds: vi.fn(),
  invoices: vi.fn(),
  packages: vi.fn(),
  registrations: vi.fn(),
  partners: vi.fn(),
  postings: vi.fn(),
  governance: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./server-session", () => ({ readFoundationServerSession: m.session }));
vi.mock("./enforcement", () => ({ readFrontendEnforcement: m.enforcement }));
vi.mock("./privacy-requests", () => ({ readFrontendPrivacyQueue: m.privacy }));
vi.mock("./member-appeals", () => ({ readFrontendAppeals: m.appeals }));
vi.mock("./staff-role-review", () => ({ readRestoredStaffRoles: m.roles }));
vi.mock("./operations-health", () => ({ readStaffOperationsHealth: m.health }));
vi.mock("./staff-claims-server", () => ({ readMyFrontendStaffClaims: m.claims }));
vi.mock("./area-activity-server", () => ({ readNativeAreaActivity: m.activity }));
vi.mock("./staff-payments", () => ({
  readStaffPaymentList: m.payments,
  readStaffBankTransfersWaiting: m.transfers,
  readStaffBankTransfersExpired: m.expired,
}));
vi.mock("./ozow-refunds", () => ({ readStaffOzowRefunds: m.refunds }));
vi.mock("./package-invoices", () => ({ readStaffPackageInvoiceRequests: m.invoices }));
vi.mock("./staff-packages", () => ({ readStaffPackages: m.packages }));
vi.mock("./staff-organisations", () => ({ readFoundationStaffRegistrations: m.registrations }));
vi.mock("./governance", () => ({ readRestoredGovernance: m.governance }));
vi.mock("./partners", () => ({ readRestoredPartnerAdmin: m.partners }));
vi.mock("./social-share-postings", () => ({ readSocialSharePostings: m.postings }));

import { readStaffHomeSummary } from "./staff-home-summary";
import { FoundationStaffReadError } from "./staff-read";

const id = "11111111-1111-4111-8111-111111111111";

/** The staff home read's own figures (counts and, for admins, staff per role). */
function staffOf(role: "moderator" | "governor" | "admin", decisions: number) {
  return {
    role,
    counts: { decisions, escalations_open: 2, decisions_expiring_24h: 1 },
    platform: role === "admin" ? { staff_by_role: { moderator: 7, governor: 2, admin: 60 } } : null,
  };
}

const TASK_CAPABILITIES = [
  "payments:view",
  "audit:view",
  "organisation:manage",
  "partner:manage",
  "social:share",
];
/** The signed-in staff member and the capabilities the database gave them. */
function holding(...capabilities: string[]) {
  m.session.mockResolvedValue({
    user: { id },
    api: {},
    account: { staff: { assigned_capabilities: capabilities } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  holding(...TASK_CAPABILITIES);
  m.governance.mockResolvedValue([{}, {}, {}]);
  m.payments.mockResolvedValue({ needs_attention: 1, awaiting_approval: 2 });
  m.transfers.mockResolvedValue({ waiting: 3 });
  m.expired.mockResolvedValue({ unresolved: 4 });
  m.refunds.mockResolvedValue({ attention: [{}, {}] });
  m.invoices.mockResolvedValue({ items: [{}], open: 1 });
  m.packages.mockResolvedValue([
    { problems: ["invoice_unpaid"] },
    { problems: ["post_move_failing", "renewal_refund_waiting"] },
    { problems: [] },
  ]);
  m.registrations.mockResolvedValue([{ status: "submitted" }, { status: "approved" }]);
  m.partners.mockResolvedValue({
    partners: [
      { status: "active", due_cents: "10000", agreement_accepted_at: "x" },
      { status: "active", due_cents: "9999", agreement_accepted_at: "x" },
      { status: "active", due_cents: "-20000", agreement_accepted_at: "x" },
      { status: "pending", due_cents: "0", agreement_accepted_at: "x" },
      { status: "pending", due_cents: "0", agreement_accepted_at: null },
    ],
  });
  m.postings.mockResolvedValue({
    items: [
      { postId: "p1", shareable: false },
      { postId: "p1", shareable: false },
      { postId: "p2", shareable: true },
    ],
  });
  m.claims.mockResolvedValue({
    items: [
      {
        mine: true,
        item_type: "listing",
        id: "a",
        queue: "content",
        expires_at: "2026-11-27T10:00:00Z",
      },
      { mine: false, item_type: "report", id: "b", queue: "reports", expires_at: "x" },
    ],
  });
  m.activity.mockResolvedValue({ today: { approve: 2, reject: 1 } });
  m.enforcement.mockResolvedValue({ suspensions: 1, bans: 2, emergency: 1 });
  m.privacy.mockResolvedValue({
    total: 2,
    overdue: 1,
    due_soon: 1,
    items: [{ assigned_to: null }, { assigned_to: "x" }],
  });
  m.appeals.mockResolvedValue({
    total: 1,
    items: [{ created_at: "2026-11-20T08:00:00Z" }],
  });
  m.roles.mockResolvedValue({
    staff_total: 3,
    staff: [{ role: "moderator" }, { role: "governor" }, { role: "admin" }],
    pending: [{}, {}],
  });
  m.health.mockResolvedValue({
    incidents: { open: 2, items: [{ level: "critical" }, { level: "warning" }] },
    jobs: [
      { job: "post_lifecycle", last_run_at: "2026-11-27T09:00:00Z", late: false },
      { job: "retention", last_run_at: null, late: true },
    ],
    emails: { waiting: 4, stuck: 6 },
    notices: { stuck: 7 },
    payments: { problems: 8 },
    deletions: {
      evidence_overdue: 3,
      accounts_blocked: 2,
      files_stuck: 2,
      legal_holds: 5,
      items: [{ reason: "legal_hold" }, { reason: "report_open" }],
    },
  });
});

describe("readStaffHomeSummary", () => {
  it("gives a moderator only their own items", async () => {
    holding("queue:view", "queue:claim", "support:view");
    const out = await readStaffHomeSummary(id, staffOf("moderator", 0));
    expect(out.shift).toEqual({
      claims: [
        {
          item_type: "listing",
          item_id: "a",
          queue: "content",
          expires_at: "2026-11-27T10:00:00Z",
        },
      ],
      escalations_open: 2,
      actions_today: 3,
    });
    expect(out).not.toHaveProperty("decisions");
    expect(m.enforcement).not.toHaveBeenCalled();
    expect(m.health).not.toHaveBeenCalled();
  });

  it("counts escalations and expiring proposals for real, and every staff member (no 50 cap)", async () => {
    const out = await readStaffHomeSummary(id, staffOf("admin", 3));
    expect(out.decisions).toMatchObject({ escalated: 3, expiring_24h: 1 });
    expect(out.shift?.escalations_open).toBe(2);
    expect(out.platform?.staff.admin).toBe(60);
  });

  it("fills the governor cards from the foundation reads", async () => {
    const out = await readStaffHomeSummary(id, staffOf("governor", 4));
    expect(out.decisions).toMatchObject({
      // Four were proposed; one lapsed, so the page lists three.
      escalated: 3,
      appeals_open: 1,
      appeals_oldest_at: "2026-11-20T08:00:00Z",
      role_changes_pending: 2,
    });
    expect(out.restrictions).toEqual({ suspensions: 1, bans: 2, emergency: 1 });
    expect(out.dsar).toMatchObject({ open: 2, overdue: 1, due_7d: 1, unassigned: 1 });
    expect(out.platform).toBeUndefined();
  });

  it("fills the admin platform, team and retention cards", async () => {
    const out = await readStaffHomeSummary(id, staffOf("admin", 0));
    expect(out.platform).toEqual({
      incidents_open: 2,
      incidents_critical: 1,
      jobs_dead: 1,
      jobs_waiting: 4,
      emails_stuck: 6,
      notices_stuck: 7,
      expiry_last_run: "2026-11-27T09:00:00Z",
      staff: { moderator: 7, governance_controller: 2, admin: 60 },
    });
    expect(out.retention).toEqual({
      evidence_overdue: 3,
      deletions_stuck: 4,
      deletions_held: 1,
      legal_holds: 5,
    });
  });

  it("leaves only the failed read unavailable, never zero", async () => {
    m.enforcement.mockRejectedValue(new Error("down"));
    m.health.mockRejectedValue(new Error("down"));
    const out = await readStaffHomeSummary(id, staffOf("admin", 0));
    expect(out.restrictions).toBeNull();
    expect(out.platform).toBeNull();
    expect(out.retention).toBeNull();
    expect(out.dsar).toMatchObject({ open: 2 });
    expect(out.decisions?.role_changes_pending).toBe(2);
  });

  it("flags a read refused for an old authenticator code, so the page can ask to re-verify", async () => {
    m.privacy.mockRejectedValue(new FoundationStaffReadError(403, true));
    const out = await readStaffHomeSummary(id, staffOf("governor", 0));
    expect(out.needs_reverify).toBe(true);
    m.privacy.mockRejectedValue(new Error("down"));
    const other = await readStaffHomeSummary(id, staffOf("governor", 0));
    expect(other.needs_reverify).toBeUndefined();
    m.governance.mockRejectedValue(new FoundationStaffReadError(403, true));
    const escalations = await readStaffHomeSummary(id, staffOf("governor", 4));
    expect(escalations.needs_reverify).toBe(true);
  });

  it("says there are no escalations without reading the list, and null when it cannot", async () => {
    const none = await readStaffHomeSummary(id, staffOf("governor", 0));
    expect(none.decisions?.escalated).toBe(0);
    expect(m.governance).not.toHaveBeenCalled();
    m.governance.mockRejectedValue(new Error("down"));
    const failed = await readStaffHomeSummary(id, staffOf("governor", 4));
    expect(failed.decisions?.escalated).toBeNull();
  });

  it("leaves a failed appeals or staff-roles figure out of the decisions card", async () => {
    m.appeals.mockRejectedValue(new Error("down"));
    m.roles.mockRejectedValue(new Error("down"));
    const out = await readStaffHomeSummary(id, staffOf("governor", 4));
    expect(out.decisions).not.toHaveProperty("appeals_open");
    expect(out.decisions).not.toHaveProperty("role_changes_pending");
  });

  it("counts the money, partner, organisation and social work the viewer may do", async () => {
    const out = await readStaffHomeSummary(id, staffOf("admin", 0));
    expect(out.tasks).toEqual({
      payments_not_delivered: 1,
      refunds_to_approve: 2,
      refunds_failed: 2,
      payment_problems: 8,
      transfers_to_confirm: 3,
      transfers_expired: 4,
      package_invoices: 1,
      // Not the unpaid invoice: that waits on the customer.
      package_problems: 1,
      registrations: 1,
      partners_to_activate: 1,
      partner_payouts: 1,
      social_take_down: 1,
    });
  });

  it("never asks for, or returns, figures the viewer has no capability for", async () => {
    holding("audit:view", "dsar:manage");
    const governor = await readStaffHomeSummary(id, staffOf("governor", 0));
    expect(governor).not.toHaveProperty("tasks");
    holding("queue:view");
    const moderator = await readStaffHomeSummary(id, staffOf("moderator", 0));
    expect(moderator).not.toHaveProperty("tasks");
    // An admin without the payments capability gets no payment figure either.
    holding("audit:view", "partner:manage");
    const limited = await readStaffHomeSummary(id, staffOf("admin", 0));
    expect(limited.tasks).toEqual({ partners_to_activate: 1, partner_payouts: 1 });
    for (const read of [m.payments, m.transfers, m.expired, m.refunds, m.invoices, m.packages])
      expect(read).not.toHaveBeenCalled();
    expect(m.registrations).not.toHaveBeenCalled();
    expect(m.postings).not.toHaveBeenCalled();
  });

  it("marks a failed task read as unread (null), never zero, and keeps the rest", async () => {
    m.payments.mockRejectedValue(new Error("down"));
    m.partners.mockRejectedValue(new Error("down"));
    m.health.mockRejectedValue(new Error("down"));
    const out = await readStaffHomeSummary(id, staffOf("admin", 0));
    expect(out.tasks).toMatchObject({
      payments_not_delivered: null,
      refunds_to_approve: null,
      partner_payouts: null,
      partners_to_activate: null,
      payment_problems: null,
      refunds_failed: 2,
    });
  });

  it("refuses a changed account", async () => {
    m.session.mockResolvedValue({ user: { id: "other" }, api: {}, account: { staff: null } });
    await expect(readStaffHomeSummary(id, staffOf("admin", 0))).rejects.toThrow();
  });
});
