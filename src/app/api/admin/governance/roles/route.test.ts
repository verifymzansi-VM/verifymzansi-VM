/** @vitest-environment node */
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { checkSensitiveActionRateLimit } from "@/lib/utils/rate-limit";
import { recordSecurityEvent } from "@/lib/security/security-events";

vi.mock("@/lib/foundation/owner-route", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  handleFoundationOwnerRoute: vi.fn(),
}));
vi.mock("@/lib/utils/rate-limit", () => ({ checkSensitiveActionRateLimit: vi.fn() }));
vi.mock("@/lib/security/security-events", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordSecurityEvent: vi.fn(),
}));

type OwnerRouteOptions = Parameters<typeof handleFoundationOwnerRoute>[0];
const staff = { accountId: "00000000-0000-4000-8000-000000000001", sessionId: "s" };
const decision = "00000000-0000-4000-8000-0000000000d1";
const rpc = vi.fn();
const api = { rpc } as unknown as Parameters<OwnerRouteOptions["command"]>[0];

async function command() {
  vi.mocked(handleFoundationOwnerRoute).mockResolvedValueOnce(NextResponse.json({}));
  await POST(
    new NextRequest("https://verifymzansi.com/api/admin/governance/roles", { method: "POST" })
  );
  const options = vi.mocked(handleFoundationOwnerRoute).mock.calls[0][0] as OwnerRouteOptions;
  expect(options).toMatchObject({ requireCaller: true, mutate: true });
  return options.command;
}
const events = () => vi.mocked(recordSecurityEvent).mock.calls.map(([input]) => input);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkSensitiveActionRateLimit).mockResolvedValue({ limited: false });
});

it("logs a role change that took effect, with the staff member and decision", async () => {
  const run = await command();
  rpc.mockResolvedValueOnce({ data: { id: decision, status: "applied" }, error: null });
  await run(
    api,
    {
      action: "propose",
      targetEmail: "person@example.invalid",
      newRole: "member",
      reason: "Left the team",
    },
    staff
  );
  rpc.mockResolvedValueOnce({ data: { id: decision, status: "applied" }, error: null });
  await run(api, { action: "approve", decisionId: decision, payloadVersion: 1 }, staff);
  expect(events()).toEqual([
    expect.objectContaining({
      event: "staff.role_changed",
      accountId: staff.accountId,
      decisionId: decision,
      email: "person@example.invalid",
      reason: "to_member",
      route: "/api/admin/governance/roles",
    }),
    expect.objectContaining({
      event: "staff.role_changed",
      accountId: staff.accountId,
      decisionId: decision,
      email: null,
      reason: "approved",
    }),
  ]);
});

it("logs no role change for a proposal still waiting, a rejection or a refusal", async () => {
  const run = await command();
  rpc.mockResolvedValueOnce({ data: { id: decision, status: "proposed" }, error: null });
  await run(
    api,
    {
      action: "propose",
      targetEmail: "person@example.invalid",
      newRole: "admin",
      reason: "Promotion",
    },
    staff
  );
  rpc.mockResolvedValueOnce({ data: { id: decision, status: "rejected" }, error: null });
  await run(api, { action: "reject", decisionId: decision }, staff);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "not authorized" } });
  await expect(
    run(api, { action: "approve", decisionId: decision, payloadVersion: 1 }, staff)
  ).rejects.toMatchObject({ status: 403 });
  expect(events()).toEqual([]);
});
