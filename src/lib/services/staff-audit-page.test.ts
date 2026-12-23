/** @vitest-environment node */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readStaffAuditPage } from "./staff-audit-page";
import { readFoundationServerSession } from "../foundation/server-session";
import { FoundationStaffCommandError } from "../foundation/staff-command";
const { redirect } = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw new Error(`Redirect:${url}`);
  }),
}));
vi.mock("../foundation/server-session", () => ({ readFoundationServerSession: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));
const actor = "11111111-1111-4111-8111-111111111111",
  target = "22222222-2222-4222-8222-222222222222",
  rpc = vi.fn();
const entry = {
  id: `governance_note:${target}`,
  occurred_at: "2026-11-04T22:00:00Z",
  actor_id: actor,
  actor_name: "Fixture reviewer",
  target_id: target,
  target_type: "case",
  action: "governance_approve",
  reason: "Independent evidence reviewed",
  target_label: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readFoundationServerSession).mockResolvedValue({
    user: { id: actor },
    api: { rpc },
  } as unknown as Awaited<ReturnType<typeof readFoundationServerSession>>);
  rpc.mockResolvedValue({
    data: { account_id: actor, page: 1, limit: 50, total: 1, items: [entry] },
    error: null,
  });
});
afterEach(() => vi.unstubAllEnvs());
it("maps protected native audit facts to the selected cards and filters without old table reads", async () => {
  const result = await readStaffAuditPage(
    {
      action: "governance_",
      actor,
      target,
      from: "2026-11-04",
      to: "2026-11-05",
      q: "evidence",
      type: "case",
    },
    1
  );
  expect(result.error).toBeNull();
  expect(result.total).toBe(1);
  expect(result.hasOlder).toBe(false);
  expect(result.actorMap.get(actor)).toBe("Fixture reviewer");
  expect(result.logs[0]).toMatchObject({
    id: entry.id,
    actor_id: actor,
    created_at: entry.occurred_at,
    reason: entry.reason,
    target_id: target,
    target_label: null,
    metadata: {},
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    "get_frontend_staff_audit_page",
    {
      p_request: {
        page: 1,
        action: "governance_",
        actor,
        target,
        from: "2026-11-04",
        to: "2026-11-05",
        q: "evidence",
        type: "case",
      },
    },
    { get: false }
  );
});
it("retains the existing invalid-ID warning semantics by excluding invalid selectors only", async () => {
  expect(
    (await readStaffAuditPage({ actor: "not-an-id", target: "partial", q: "evidence" }, 1)).error
  ).toBeNull();
  expect(rpc).toHaveBeenCalledWith(
    "get_frontend_staff_audit_page",
    { p_request: { page: 1, q: "evidence" } },
    { get: false }
  );
});
it("treats failed, foreign or contradictory reads as unavailable rather than empty history", async () => {
  for (const response of [
    { data: null, error: { code: "XX000" } },
    { data: { account_id: target, page: 1, limit: 50, total: 1, items: [entry] }, error: null },
    { data: { account_id: actor, page: 1, limit: 50, total: 0, items: [entry] }, error: null },
  ]) {
    rpc.mockResolvedValueOnce(response);
    const result = await readStaffAuditPage({}, 1);
    expect(result.error).not.toBeNull();
    expect(result.logs).toEqual([]);
  }
});
it("returns to the selected audit filters after native authenticator confirmation", async () => {
  rpc.mockRejectedValueOnce(new FoundationStaffCommandError(403, "Authenticator required", true));
  await expect(readStaffAuditPage({ action: "governance_" }, 2)).rejects.toThrow("Redirect:");
  expect(redirect).toHaveBeenCalledWith(
    expect.stringContaining("next=%2Fadmin%2Faudit-log%3Faction%3Dgovernance_%26page%3D2")
  );
});
it.each([
  "setting",
  "support_ticket",
  "member_invitation",
  "phone_number",
  "cost_alarm",
  "organisation_registration",
])("reads entries about a %s", async (target_type) => {
  rpc.mockResolvedValue({
    data: {
      account_id: actor,
      page: 1,
      limit: 50,
      total: 1,
      items: [{ ...entry, target_type, target_id: null, action: "example_changed", reason: null }],
    },
    error: null,
  });
  const result = await readStaffAuditPage({}, 1);
  expect(result.error).toBeNull();
  expect(result.logs[0]).toMatchObject({ id: entry.id, target_type, target_id: null });
});
