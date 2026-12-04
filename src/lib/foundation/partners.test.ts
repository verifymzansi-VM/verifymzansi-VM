import { describe, expect, it, vi } from "vitest";
import {
  acceptFoundationPartnerAgreement,
  decideFoundationCommission,
  decideRestoredCommission,
  enterFoundationPartnerCode,
  readFoundationPartnerCodeBox,
  recordRestoredPartnerPayout,
  readFoundationPartnerDashboard,
  recordFoundationAcquisition,
  recordRestoredAcquisitionCookie,
  saveFoundationPartner,
  saveRestoredPartner,
} from "./partners";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const api = (result: unknown) =>
  ({ rpc: vi.fn().mockResolvedValue(result) }) as unknown as FoundationAuthenticatedApi & {
    rpc: ReturnType<typeof vi.fn>;
  };

describe("foundation partner adapter", () => {
  it("sends only provided attribution fields and allowlisted UTM keys", async () => {
    const client = api({ data: { source: "partner", recorded: true }, error: null });
    await recordFoundationAcquisition(client, {
      partner_code: "abcd12",
      utm: { utm_source: "flyer" },
    });
    expect(client.rpc).toHaveBeenCalledWith("record_my_acquisition", {
      p_utm: { utm_source: "flyer" },
      p_partner_code: "abcd12",
    });
    for (const bad of [
      { utm: { tracking_id: "x" } },
      { landing_path: "https://elsewhere.example/" },
      { referrer_host: "Bad Host" },
      { source: "partner" },
    ])
      await expect(recordFoundationAcquisition(client, bad)).rejects.toMatchObject({
        reason: "invalid",
      });
  });

  it("parses the dashboard strictly and accepts a non-partner", async () => {
    expect(await readFoundationPartnerDashboard(api({ data: null, error: null }))).toBeNull();
    await expect(
      readFoundationPartnerDashboard(
        api({
          data: {
            code: "ABCD12",
            status: "active",
            rate_bps: 2000,
            referrals: 1,
            paying_referrals: 1,
            totals: {},
            recent: [],
            agreement_version: null,
            agreement_accepted_at: null,
            due_cents: "-500",
            clawback_cents: "500",
            payouts: [],
            referred_account_id: id,
          },
          error: null,
        })
      )
    ).rejects.toMatchObject({ reason: "unavailable" });
  });
  it("keeps a valid referral from the existing cookie when other fields are invalid", async () => {
    const client = api({ data: { source: "partner", recorded: true }, error: null });
    await recordRestoredAcquisitionCookie(
      client,
      encodeURIComponent(
        JSON.stringify({
          partnerCode: "FIXTURE21",
          landingPath: "https://example.invalid",
          source: "SOCIAL",
          utm: { utm_medium: "social", unknown: "ignored" },
        })
      )
    );
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("record_my_acquisition", {
      p_partner_code: "FIXTURE21",
      p_source: "social",
      p_utm: { utm_medium: "social" },
    });
  });

  it("never marks a single commission paid, and sends no partner rate", async () => {
    const client = api({ data: { id, status: "approved" }, error: null });
    await expect(
      decideFoundationCommission(client, {
        commission_id: id,
        action: "mark_paid",
        reference: "EFT 0001",
        reason: "Synthetic payout",
      })
    ).rejects.toMatchObject({ reason: "invalid" });
    expect(() =>
      decideRestoredCommission(client, {
        commission_id: id,
        action: "mark_paid",
        reason: "Synthetic payout",
      })
    ).toThrow();
    const saved = { id, code: "ABCD12", status: "pending", commission_bps: null, revision: 1 };
    const saving = api({ data: saved, error: null });
    const change = {
      account_id: id,
      action: "create",
      code: "ABCD12",
      reason: "Synthetic partner",
    };
    await expect(saveFoundationPartner(saving, change)).resolves.toEqual(saved);
    expect(saving.rpc.mock.calls[0][1]).not.toHaveProperty("p_commission_bps");
    await expect(
      saveFoundationPartner(saving, { ...change, commission_bps: 2000 })
    ).rejects.toMatchObject({ reason: "invalid" });
    await expect(
      saveFoundationPartner(saving, { ...change, action: "set_rate" })
    ).rejects.toMatchObject({ reason: "invalid" });
    expect(() => saveRestoredPartner(saving, { ...change, commission_bps: 2000 })).toThrow();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(saving.rpc).toHaveBeenCalledTimes(1);
  });

  it("words the activation and payout refusals", async () => {
    const refused = (details: string) =>
      api({
        data: null,
        error: { code: details.startsWith("staff_") ? "42501" : "PT409", details },
      });
    await expect(
      saveRestoredPartner(refused("partner_agreement_required"), {
        account_id: id,
        action: "activate",
        reason: "Synthetic activation",
      })
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/partner agreement/) });
    const payout = {
      partner_id: id,
      expected_cents: 12_000,
      reference: "EFT 2026-12",
      reason: "Monthly partner payout",
      request_id: id,
    };
    for (const [details, words] of [
      ["payout_changed", /amount due changed/],
      ["payout_below_minimum", /at least R100/],
      ["partner_not_payable", /cannot be paid now/],
      ["staff_same_identity", /different staff member/],
    ] as const)
      await expect(recordRestoredPartnerPayout(refused(details), payout)).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(words),
      });
    const done = {
      id,
      partner_id: id,
      amount_cents: "12000",
      commission_cents: "15000",
      clawback_cents: "3000",
      reference: "EFT 2026-12",
      created_at: "2026-12-04T08:00:00Z",
      repeated: false,
    };
    const client = api({ data: done, error: null });
    await expect(recordRestoredPartnerPayout(client, payout)).resolves.toEqual(done);
    expect(client.rpc).toHaveBeenCalledWith(
      "staff_record_partner_payout",
      {
        p_partner: id,
        p_expected_cents: 12_000,
        p_reference: "EFT 2026-12",
        p_reason: "Monthly partner payout",
        p_request_id: id,
      },
      { get: false }
    );
    expect(() =>
      recordRestoredPartnerPayout(client, { ...payout, expected_cents: 9_999 })
    ).toThrow();
  });

  it("accepts the agreement and links a typed partner code with plain refusals", async () => {
    const accepted = api({
      data: {
        agreement_version: "partner-agreement-v1",
        agreement_accepted_at: "2026-12-04T08:00:00Z",
      },
      error: null,
    });
    await acceptFoundationPartnerAgreement(accepted, {
      version: "partner-agreement-v1",
      signed_name: "Thando Dlamini",
    });
    expect(accepted.rpc).toHaveBeenCalledWith("accept_partner_agreement", {
      p_version: "partner-agreement-v1",
      p_signed_name: "Thando Dlamini",
    });
    await expect(
      acceptFoundationPartnerAgreement(accepted, {
        version: "partner-agreement-v2",
        signed_name: "T D",
      })
    ).rejects.toMatchObject({ reason: "invalid" });

    const linked = api({ data: { partner_code: "THANDO24", linked: true }, error: null });
    await expect(enterFoundationPartnerCode(linked, { code: " thando24 " })).resolves.toEqual({
      partner_code: "THANDO24",
      linked: true,
    });
    expect(linked.rpc).toHaveBeenCalledWith("enter_partner_code", { p_code: "thando24" });
    for (const [details, reason] of [
      ["partner_code_unknown", "unknown"],
      ["partner_code_own", "own"],
      ["partner_code_closed", "closed"],
    ] as const)
      await expect(
        enterFoundationPartnerCode(api({ data: null, error: { code: "PT409", details } }), {
          code: "THANDO24",
        })
      ).rejects.toMatchObject({ name: "PartnerCodeError", reason });
    await expect(enterFoundationPartnerCode(linked, { code: "no!" })).rejects.toMatchObject({
      reason: "invalid",
    });
    expect(await readFoundationPartnerCodeBox(api({ data: { open: true }, error: null }))).toEqual({
      open: true,
    });
  });

  it("maps a self-management refusal to forbidden", async () => {
    await expect(
      saveFoundationPartner(
        api({ data: null, error: { code: "42501", details: "self_partner" } }),
        {
          account_id: id,
          action: "suspend",
          reason: "Synthetic suspension",
        }
      )
    ).rejects.toMatchObject({ reason: "forbidden" });
  });
});
