/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import {
  decideRestoredCommission,
  recordRestoredPartnerPayout,
  saveRestoredPartner,
} from "@/lib/foundation/partners";
import {
  inviteFrontendStaffOrganisationAdmin,
  manageFrontendStaffOrganisation,
  revokeFrontendStaffOrganisationInvite,
  saveFrontendStaffOrganisation,
} from "@/lib/foundation/staff-organisation-commands";
import { recordSecurityEvent } from "@/lib/security/security-events";

vi.mock("@/lib/security/security-events", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordSecurityEvent: vi.fn(),
}));

vi.mock("@/lib/foundation/owner-route", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  handleFoundationOwnerRoute: vi.fn(),
}));
vi.mock("@/lib/foundation/partners", () => ({
  decideRestoredCommission: vi.fn(),
  recordRestoredPartnerPayout: vi.fn(),
  saveRestoredPartner: vi.fn(),
}));
vi.mock("@/lib/foundation/staff-organisation-commands", () => ({
  inviteFrontendStaffOrganisationAdmin: vi.fn(),
  manageFrontendStaffOrganisation: vi.fn(),
  revokeFrontendStaffOrganisationInvite: vi.fn(),
  saveFrontendStaffOrganisation: vi.fn(),
}));

type OwnerRouteOptions = Parameters<typeof handleFoundationOwnerRoute>[0];

const id = "00000000-0000-4000-8000-000000000001";
const reason = "Agreed with finance";
const done = { done: true };
const api = { rpc: vi.fn() } as unknown as Parameters<OwnerRouteOptions["command"]>[0];

async function command() {
  const answer = NextResponse.json({ ok: true });
  vi.mocked(handleFoundationOwnerRoute).mockResolvedValueOnce(answer);
  const request = new NextRequest("https://verifymzansi.com/api/admin/commercial", {
    method: "POST",
  });
  expect(await POST(request)).toBe(answer);
  const options = vi.mocked(handleFoundationOwnerRoute).mock.calls[0][0] as OwnerRouteOptions;
  expect(options).toMatchObject({ action: "admin:commercial", mutate: true, maxBytes: 16000 });
  expect(options.request).toBeInstanceOf(NextRequest);
  return options.command;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const helper of [
    decideRestoredCommission,
    recordRestoredPartnerPayout,
    saveRestoredPartner,
    inviteFrontendStaffOrganisationAdmin,
    manageFrontendStaffOrganisation,
    revokeFrontendStaffOrganisationInvite,
    saveFrontendStaffOrganisation,
  ])
    vi.mocked(helper).mockResolvedValue(done as never);
});

// handleFoundationOwnerRoute owns CSRF, sign-in and body limits; staff
// commands check the role and two-step policy in the database. Payment
// commands are covered end to end in payments.test.ts.
describe("POST /api/admin/commercial on foundation", () => {
  it("routes organisation actions to the staff organisation commands", async () => {
    const run = await command();
    const upsert = { action: "organisation.upsert", values: { name: "Org" }, reason };
    await run(api, upsert);
    expect(saveFrontendStaffOrganisation).toHaveBeenCalledWith(api, upsert);
    const manage = { action: "organisation.manage", organisationId: id, operation: "note", reason };
    await run(api, manage);
    expect(manageFrontendStaffOrganisation).toHaveBeenCalledWith(api, { ...manage, values: {} });
    const invite = {
      action: "organisation.invite_admin",
      organisationId: id,
      email: "admin@example.com",
      reason,
    };
    await run(api, invite);
    expect(inviteFrontendStaffOrganisationAdmin).toHaveBeenCalledWith(api, invite);
    await run(api, { action: "organisation.revoke_invite", inviteId: id, reason });
    expect(revokeFrontendStaffOrganisationInvite).toHaveBeenCalledWith(api, id, reason);
  });

  it("saves partners, decides commissions and records payouts", async () => {
    const run = await command();
    await run(api, {
      action: "partner.manage",
      userId: id,
      operation: "activate",
      values: { notes: "  " },
      reason,
    });
    expect(saveRestoredPartner).toHaveBeenCalledExactlyOnceWith(api, {
      account_id: id,
      action: "activate",
      reason,
      code: undefined,
      note: undefined,
    });
    await run(api, {
      action: "commission.manage",
      commissionId: id,
      operation: "reverse",
      values: {},
      reason,
    });
    expect(decideRestoredCommission).toHaveBeenCalledExactlyOnceWith(api, {
      commission_id: id,
      action: "reverse",
      reason,
    });
    await run(api, {
      action: "partner.payout",
      partnerId: id,
      expectedCents: 12_000,
      reference: "EFT 2026-12 THANDO",
      requestId: id,
      reason,
    });
    expect(recordRestoredPartnerPayout).toHaveBeenCalledExactlyOnceWith(api, {
      partner_id: id,
      expected_cents: 12_000,
      reference: "EFT 2026-12 THANDO",
      reason,
      request_id: id,
    });
    await expect(
      run(api, {
        action: "commission.manage",
        commissionId: id,
        operation: "approve",
        values: { amountCents: 100 },
        reason,
      })
    ).rejects.toMatchObject({ status: 422 });
  });

  it("refuses a partner rate, marking one commission paid and a payout under R100", async () => {
    const run = await command();
    for (const body of [
      { action: "partner.manage", userId: id, operation: "rate", values: {}, reason },
      {
        action: "partner.manage",
        userId: id,
        operation: "create",
        values: { commissionBps: 1000 },
        reason,
      },
      { action: "commission.manage", commissionId: id, operation: "mark_paid", values: {}, reason },
      {
        action: "partner.payout",
        partnerId: id,
        expectedCents: 9_999,
        reference: "EFT 1",
        requestId: id,
        reason,
      },
    ])
      await expect(run(api, body)).rejects.toMatchObject({ name: "ZodError" });
    expect(saveRestoredPartner).not.toHaveBeenCalled();
    expect(decideRestoredCommission).not.toHaveBeenCalled();
    expect(recordRestoredPartnerPayout).not.toHaveBeenCalled();
  });

  it("refuses the retired trial, programme and settings actions, and invalid input", async () => {
    const run = await command();
    for (const action of ["trial.override", "settings.update", "trial_extension.offer"])
      await expect(run(api, { action, userId: id, kind: "NONE", reason })).rejects.toMatchObject({
        name: "ZodError",
      });
    await expect(run(api, { action: "payment.reverse", paymentId: id, reason })).rejects.toThrow();
  });
});

describe("organisation administrator changes in the security log", () => {
  const staff = { accountId: "00000000-0000-4000-8000-0000000000aa", sessionId: "s" };
  const manage = (operation: string) => ({
    action: "organisation.manage",
    organisationId: id,
    operation,
    values: { userId: id },
    reason,
  });

  it("logs a removed administrator with who removed them, after the command succeeds", async () => {
    const run = await command();
    await run(api, manage("remove_admin"), staff);
    expect(vi.mocked(recordSecurityEvent).mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        event: "organisation.admin_changed",
        accountId: staff.accountId,
        targetAccountId: id,
        reason: "removed_by_staff",
      }),
    ]);
  });

  it("logs nothing when the removal is refused or for other operations", async () => {
    const run = await command();
    vi.mocked(manageFrontendStaffOrganisation).mockRejectedValueOnce(new Error("refused"));
    await expect(run(api, manage("remove_admin"), staff)).rejects.toThrow("refused");
    await run(api, manage("note"), staff);
    expect(recordSecurityEvent).not.toHaveBeenCalled();
  });
});
