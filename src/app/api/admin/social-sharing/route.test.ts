/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import {
  changeSocialSharePosting,
  socialSharePostingRefusal,
} from "@/lib/foundation/social-share-postings";

vi.mock("@/lib/foundation/owner-route", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  handleFoundationOwnerRoute: vi.fn(),
}));

type OwnerRouteOptions = Parameters<typeof handleFoundationOwnerRoute>[0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(handleFoundationOwnerRoute).mockResolvedValue(NextResponse.json({ ok: true }));
});

// handleFoundationOwnerRoute owns same-origin, CSRF, the per-client rate
// limit, sign-in and the body cap (src/lib/foundation/owner-route.test.ts);
// the commands are tested in src/lib/foundation/social-share-postings.test.ts.
describe("POST /api/admin/social-sharing", () => {
  it("is a guarded, bounded write with its own rate-limit bucket", async () => {
    await POST(
      new NextRequest("https://verifymzansi.com/api/admin/social-sharing", { method: "POST" })
    );
    expect(vi.mocked(handleFoundationOwnerRoute).mock.calls[0][0]).toMatchObject({
      action: "admin:social-sharing",
      mutate: true,
      maxBytes: 1024,
      command: changeSocialSharePosting,
      refusal: socialSharePostingRefusal,
    } satisfies Partial<OwnerRouteOptions>);
  });
});
