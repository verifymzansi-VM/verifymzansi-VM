/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

import { GET } from "./route";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { buildVerificationSummary, summaryRefusal } from "@/lib/foundation/verification-summary";

vi.mock("@/lib/foundation/owner-route", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  handleFoundationOwnerRoute: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/verification-summary", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  buildVerificationSummary: vi.fn(),
}));

type Options = Parameters<typeof handleFoundationOwnerRoute>[0];

beforeEach(() => vi.clearAllMocks());

describe("GET /api/me/verification-summary", () => {
  it("is a read with its own rate-limit action that returns the summary", async () => {
    const answer = NextResponse.json({ ok: true });
    vi.mocked(handleFoundationOwnerRoute).mockResolvedValue(answer);
    const request = new NextRequest("https://verifymzansi.com/api/me/verification-summary");
    expect(await GET(request)).toBe(answer);
    const options = vi.mocked(handleFoundationOwnerRoute).mock.calls[0][0] as Options;
    expect(options).toMatchObject({
      action: "verification-summary:read",
      mutate: false,
      unavailableMessage: "Business checks could not be loaded",
    });
    const summary = { idReviewed: true, total: 0, businesses: [] };
    vi.mocked(buildVerificationSummary).mockResolvedValue(summary);
    const api = {} as Parameters<Options["command"]>[0];
    expect(await options.command(api, null)).toBe(summary);
    expect(buildVerificationSummary).toHaveBeenCalledWith(api);
  });

  it("says plainly when the account can't apply, and leaves other failures unavailable", () => {
    expect(summaryRefusal(new FoundationStaffCommandError(403, "staff text"))).toEqual({
      status: 403,
      error: "Your account can't apply for badges right now.",
      reason: "account_restricted",
    });
    expect(summaryRefusal(new FoundationStaffCommandError(503, "x"))).toBeNull();
    expect(summaryRefusal(new Error("down"))).toBeNull();
  });
});
