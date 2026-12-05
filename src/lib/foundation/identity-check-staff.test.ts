/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import {
  identityCheckModeRequest,
  identityCheckSettingRefusal,
  readIdentityCheckForCase,
  readIdentityCheckSettings,
  setIdentityCheckMode,
} from "./identity-check-staff";
import { roleHasCapability } from "@/lib/auth/admin-access";

vi.mock("server-only", () => ({}));

const api = (answer: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(answer);
  return { api: { rpc } as unknown as FoundationAuthenticatedApi, rpc };
};
/** What a refused command answers on the route. */
async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return identityCheckSettingRefusal(error);
  }
  throw new Error("expected a refusal");
}

describe("the ID check setting", () => {
  it("is read with its pause, counts and latest changes", async () => {
    const { api: reader, rpc } = api({
      data: {
        account_id: "11111111-1111-4111-8111-111111111111",
        mode: "staff_final",
        changed_at: "2026-11-20T10:00:00Z",
        paused_until: "2026-11-20T12:15:00Z",
        pause_reason: "no_credit",
        last_7_days: {
          checks: 42,
          approved: 36,
          with_staff: 6,
          declined: 0,
          asked_person: 0,
          unavailable: 1,
        },
        recent_changes: [
          {
            from_mode: "manual",
            to_mode: "staff_final",
            changed_by: "11111111-1111-4111-8111-111111111111",
            reason: "Launch: Didit on",
            changed_at: "2026-11-20T10:00:00Z",
          },
        ],
      },
      error: null,
    });
    expect(await readIdentityCheckSettings(reader)).toEqual({
      mode: "staff_final",
      pausedUntil: "2026-11-20T12:15:00Z",
      pauseReason: "no_credit",
      last7Days: { checks: 42, approved: 36, withStaff: 6, declined: 0, askedPerson: 0 },
      recentChanges: [
        {
          fromMode: "manual",
          toMode: "staff_final",
          reason: "Launch: Didit on",
          changedAt: "2026-11-20T10:00:00Z",
        },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("get_identity_check_settings", {}, { get: false });
  });

  it("is changed with the chosen mode and the reason", async () => {
    const { api: writer, rpc } = api({
      data: { mode: "manual", changed: true, resumed: false },
      error: null,
    });
    const input = identityCheckModeRequest.parse({ mode: "manual", reason: "  Back to staff  " });
    expect(await setIdentityCheckMode(writer, input)).toEqual({
      mode: "manual",
      changed: true,
      resumed: false,
    });
    expect(rpc).toHaveBeenCalledWith(
      "set_identity_check_mode",
      { p_mode: "manual", p_reason: "Back to staff" },
      { get: false }
    );
  });

  it("saves the two Didit settings like Manual", async () => {
    for (const mode of ["staff_final", "automatic"] as const) {
      const { api: writer, rpc } = api({
        data: { mode, changed: true, resumed: false },
        error: null,
      });
      expect(await setIdentityCheckMode(writer, { mode, reason: "Launch: Didit on" })).toEqual({
        mode,
        changed: true,
        resumed: false,
      });
      expect(rpc).toHaveBeenCalledWith(
        "set_identity_check_mode",
        { p_mode: mode, p_reason: "Launch: Didit on" },
        { get: false }
      );
    }
  });

  it("can be changed only by staff with a recent 2-step check: an expired one is sent to verify again", async () => {
    const { api: writer } = api({
      data: null,
      error: { code: "42501", message: "staff second-factor verification expired" },
    });
    expect(
      await refusalOf(setIdentityCheckMode(writer, { mode: "manual", reason: "Launch" }))
    ).toMatchObject({ status: 403, code: "step_up_required", redirectUrl: "/staff/two-step" });
  });

  it("can be changed only by admins: other staff are refused", async () => {
    const { api: writer } = api({
      data: null,
      error: { code: "42501", message: "capability not granted" },
    });
    expect(
      await refusalOf(setIdentityCheckMode(writer, { mode: "manual", reason: "Launch" }))
    ).toMatchObject({ status: 403, reason: "identity_check_not_allowed" });
    expect(roleHasCapability("admin", "identity_check:configure")).toBe(true);
    expect(roleHasCapability("governance_controller", "identity_check:configure")).toBe(false);
    expect(roleHasCapability("moderator", "identity_check:configure")).toBe(false);
  });

  it("refuses an unknown mode, a short reason and extra fields before the database", () => {
    for (const body of [
      { mode: "off", reason: "A good reason" },
      { mode: "manual", reason: "abc" },
      { mode: "manual", reason: "A good reason", by: "someone" },
    ]) {
      const parsed = identityCheckModeRequest.safeParse(body);
      expect(parsed.success).toBe(false);
      expect(identityCheckSettingRefusal(parsed.error)).toMatchObject({ status: 422 });
    }
  });
});

describe("the case's automatic check", () => {
  const caseId = "11111111-1111-4111-8111-000000000001";
  const submission = "11111111-1111-4111-8111-000000000002";
  const check = {
    id: "11111111-1111-4111-8111-000000000003",
    status: "with_staff",
    submission_id: submission,
    reasons: ["names_differ"],
    created_at: "2026-12-05T08:00:00.000Z",
    finished_at: "2026-12-05T08:05:00.000Z",
    declined_at: null,
    asked_at: null,
    ask_reason: null,
    consent_version: "identity-check-consent-v2",
    consented_at: "2026-12-05T08:00:00.000Z",
  };

  it("is shown for the submission under review", async () => {
    const { api: client, rpc } = api({ data: { check }, error: null });
    expect(await readIdentityCheckForCase(client, caseId, submission)).toEqual({
      status: "with_staff",
      reasons: ["names_differ"],
      createdAt: check.created_at,
      finishedAt: check.finished_at,
      declinedAt: null,
      askedAt: null,
      askReason: null,
    });
    expect(rpc).toHaveBeenCalledWith(
      "get_identity_check_for_case",
      { p_case: caseId },
      {
        get: false,
      }
    );
  });

  it("is none for a case with no check, or a check of another submission", async () => {
    expect(
      await readIdentityCheckForCase(
        api({ data: { check: null }, error: null }).api,
        caseId,
        submission
      )
    ).toBeNull();
    expect(
      await readIdentityCheckForCase(
        api({
          data: { check: { ...check, submission_id: null, status: "not_finished" } },
          error: null,
        }).api,
        caseId,
        submission
      )
    ).toBeNull();
  });

  it("fails when the read fails, so the case view goes on without it", async () => {
    await expect(
      readIdentityCheckForCase(
        api({
          data: null,
          error: { code: "42501", message: "one current independent held case required" },
        }).api,
        caseId,
        submission
      )
    ).rejects.toThrow("Identity check read failed");
  });
});
