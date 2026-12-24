/** @vitest-environment node */
import { beforeEach, expect, it, vi } from "vitest";
import { getStaffDashboard, getStaffNavCounts } from "./staff-dashboard";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readStaffHomeSummary } from "@/lib/foundation/staff-home-summary";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
vi.mock("@/lib/foundation/server-session", () => ({ readFoundationServerSession: vi.fn() }));
vi.mock("@/lib/foundation/staff-home-summary", () => ({ readStaffHomeSummary: vi.fn() }));
const reads = vi.hoisted(() => ({
  appeals: vi.fn(),
  privacy: vi.fn(),
  roles: vi.fn(),
  governance: vi.fn(),
  refunds: vi.fn(),
}));
vi.mock("@/lib/foundation/governance", () => ({ readRestoredGovernance: reads.governance }));
vi.mock("@/lib/foundation/ozow-refunds", () => ({ readStaffOzowRefunds: reads.refunds }));
vi.mock("@/lib/foundation/member-appeals", () => ({ readFrontendAppeals: reads.appeals }));
vi.mock("@/lib/foundation/privacy-requests", () => ({ readFrontendPrivacyQueue: reads.privacy }));
vi.mock("@/lib/foundation/staff-role-review", () => ({ readRestoredStaffRoles: reads.roles }));
const id = "11111111-1111-4111-8111-111111111111";
const rpc = vi.fn();
const overview = {
  version: 1,
  role: "admin",
  generated_at: "2026-11-03T12:00:00Z",
  counts: {
    reports: 3,
    content: 4,
    kyc: 5,
    business_kyc: 6,
    decisions: 7,
    escalations_open: 1,
    decisions_expiring_24h: 0,
  },
  claims: [],
  platform: {
    jobs_waiting: 1,
    cost_alarms: 0,
    active_staff: 2,
    staff_by_role: { moderator: 0, governor: 0, admin: 2 },
  },
  restored_queues: {
    reports: { open: 3, oldest_at: null, breached: 1, claimed: 1 },
    content: { pending: 4, oldest_at: null, claimed: 1 },
    kyc: { pending: 5, oldest_at: null, high_risk: 1, claimed: 1 },
    business_kyc: { pending: 6, oldest_at: null, breached: 1, claimed: 1 },
    support: null,
  },
};
const DECIDER = ["queue:view", "decision:approve", "appeal:decide", "dsar:manage", "role:review"];
function signedInAs(role: "moderator" | "governor" | "admin", capabilities: string[]) {
  vi.mocked(readFoundationServerSession).mockResolvedValue({
    user: { id },
    account: { staff: { role, assigned_capabilities: capabilities } },
    api: { rpc },
  } as unknown as Awaited<ReturnType<typeof readFoundationServerSession>>);
}
beforeEach(() => {
  vi.clearAllMocks();
  signedInAs("admin", DECIDER);
  // Seven proposed, of which the page still lists five.
  reads.governance.mockResolvedValue([{}, {}, {}, {}, {}]);
  reads.appeals.mockResolvedValue({ total: 2 });
  reads.privacy.mockResolvedValue({ total: 9, overdue: 4 });
  reads.roles.mockResolvedValue({ pending: [{}] });
  rpc.mockResolvedValue({ data: overview, error: null });
  vi.mocked(readStaffHomeSummary).mockRejectedValue(new Error("summary unavailable"));
});
it("adds the summary cards the staff home reads separately", async () => {
  vi.mocked(readStaffHomeSummary).mockResolvedValue({
    shift: null,
    restrictions: { suspensions: 1, bans: 2, emergency: 0 },
  });
  expect(await getStaffDashboard(id)).toMatchObject({
    queues: overview.restored_queues,
    shift: null,
    restrictions: { suspensions: 1, bans: 2, emergency: 0 },
  });
});
it("loads restored staff cards and badges from the verified caller's API", async () => {
  expect(await getStaffDashboard(id)).toMatchObject({
    role: "admin",
    queues: overview.restored_queues,
    platform: null,
    decisions: null,
  });
  expect(await getStaffNavCounts(id)).toEqual({
    reports: 3,
    content: 4,
    kyc: 5,
    business_kyc: 6,
    // The support inbox read failed here: unknown, never left out or zero.
    support: null,
    decisions: 5,
    appeals: 2,
    dsar_overdue: 4,
    role_changes: 1,
  });
  expect(rpc).toHaveBeenCalledWith("get_staff_dashboard", {});
});
it("leaves an absent presentation contract unavailable instead of fabricating empty queues", async () => {
  rpc.mockResolvedValue({ data: { ...overview, restored_queues: undefined }, error: null });
  expect(await getStaffDashboard(id)).toBeNull();
});
it("refuses a caller change before querying and never falls back after a native refusal", async () => {
  expect(await getStaffDashboard("22222222-2222-4222-8222-222222222222")).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  expect(await getStaffDashboard(id)).toBeNull();
  // The queues are unknown; the badges read on their own still show.
  expect(await getStaffNavCounts(id)).toEqual({
    reports: null,
    kyc: null,
    content: null,
    business_kyc: null,
    support: null,
    decisions: null,
    appeals: 2,
    dsar_overdue: 4,
    role_changes: 1,
  });
});
it("gives a moderator no decision badges and never asks for them", async () => {
  signedInAs("moderator", ["queue:view", "queue:claim", "support:view"]);
  rpc.mockResolvedValue({
    data: { ...overview, role: "moderator", platform: null },
    error: null,
  });
  const counts = await getStaffNavCounts(id);
  expect(counts).toMatchObject({ reports: 3, kyc: 5 });
  for (const badge of ["decisions", "appeals", "dsar_overdue", "role_changes"])
    expect(counts).not.toHaveProperty(badge);
  expect(reads.appeals).not.toHaveBeenCalled();
  expect(reads.privacy).not.toHaveBeenCalled();
  expect(reads.roles).not.toHaveBeenCalled();
});
it("counts the refunds that need staff for someone who may see payments, and for nobody else", async () => {
  expect(await getStaffNavCounts(id)).not.toHaveProperty("refunds");
  expect(reads.refunds).not.toHaveBeenCalled();
  signedInAs("admin", [...DECIDER, "payments:view"]);
  reads.refunds.mockResolvedValue({ attention: [{}, {}, {}] });
  expect(await getStaffNavCounts(id)).toMatchObject({ refunds: 3 });
  reads.refunds.mockRejectedValue(new Error("down"));
  expect(await getStaffNavCounts(id)).toMatchObject({ refunds: null, reports: 3 });
});
it("shows a badge as unknown, without throwing, when its read needs a newer code or fails", async () => {
  signedInAs("governor", DECIDER);
  rpc.mockResolvedValue({ data: { ...overview, role: "governor", platform: null }, error: null });
  reads.appeals.mockRejectedValue(new FoundationStaffCommandError(403, "Verify again", true));
  reads.privacy.mockRejectedValue(new Error("down"));
  expect(await getStaffNavCounts(id)).toMatchObject({
    reports: 3,
    decisions: 5,
    appeals: null,
    dsar_overdue: null,
    role_changes: 1,
  });
  reads.governance.mockRejectedValue(new FoundationStaffCommandError(403, "Verify again", true));
  expect(await getStaffNavCounts(id)).toMatchObject({ reports: 3, decisions: null });
});
