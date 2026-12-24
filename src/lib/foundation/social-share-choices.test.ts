/** @vitest-environment node */
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleSocialShareChange, readMySocialShareChoices } from "./social-share-choices";
import { createFoundationRouteContext } from "./request-route";
import { checkRateLimit } from "../utils/rate-limit";
import { SOCIAL_SHARE_WORDING_VERSION } from "../social-share";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

vi.mock("./request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("./runtime-connection", () => ({ readFoundationRuntimeConnection: () => ({}) }));
vi.mock("../utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture" }),
}));

const post = "11111111-1111-4111-8111-111111111111",
  other = "33333333-3333-4333-8333-333333333333",
  csrf = "c".repeat(64),
  rpc = vi.fn();
const body = { postId: post, granted: true, wording_version: SOCIAL_SHARE_WORDING_VERSION };
function request(input: unknown = body, valid = true) {
  return new NextRequest("https://verifymzansi.com/api/foundation/social-share", {
    method: "POST",
    headers: {
      origin: "https://verifymzansi.com",
      "content-type": "application/json",
      cookie: `vm_csrf=${csrf}`,
      ...(valid ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(input),
  });
}
const saved = (postId = post) => ({
  data: { post_id: postId, granted: true, recorded_at: "2026-12-05T10:00:00+00:00" },
  error: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false });
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticate: async () => ({ rpc }),
    authenticateCaller: async () => ({
      api: { rpc },
      accountId: "00000000-0000-4000-8000-0000000000aa",
    }),
    respond: async (r: NextResponse) => r,
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
  rpc.mockResolvedValue(saved());
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/foundation/social-share", () => {
  it("records the answer with the wording version through the owner command", async () => {
    const response = await handleSocialShareChange(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ postId: post, granted: true });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "set_my_post_social_share_choice",
      { p_post: post, p_granted: true, p_wording_version: SOCIAL_SHARE_WORDING_VERSION },
      { get: false }
    );
    expect(checkRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "account:social-share" })
    );
  });

  it("refuses forged input, an old wording and a missing CSRF token before any command", async () => {
    for (const input of [
      { ...body, owner_id: other },
      { ...body, wording_version: "social-share-2020-01" },
      { ...body, granted: "yes" },
      { ...body, postId: "not-a-post" },
      {},
    ])
      expect((await handleSocialShareChange(request(input))).status).toBe(422);
    expect((await handleSocialShareChange(request(body, false))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("explains each refusal of the database", async () => {
    const cases: Array<[{ code: string; details?: string }, number, string]> = [
      [{ code: "22023", details: "social_share_unavailable" }, 409, "social_share_unavailable"],
      [{ code: "22023", details: "social_share_terms_required" }, 409, "posting_terms_required"],
      [{ code: "22023", details: "social_share_limit" }, 429, "social_share_limit"],
      [{ code: "22023", details: "social_share_invalid" }, 422, "social_share_invalid"],
      [{ code: "42501" }, 403, "post_access_unavailable"],
    ];
    for (const [error, status, reason] of cases) {
      rpc.mockResolvedValueOnce({ data: null, error });
      const response = await handleSocialShareChange(request());
      expect(response.status).toBe(status);
      expect((await response.json()).reason).toBe(reason);
    }
  });

  it("does not trust a reply about another post", async () => {
    rpc.mockResolvedValueOnce(saved(other));
    expect((await handleSocialShareChange(request())).status).toBe(503);
  });
});

describe("readMySocialShareChoices", () => {
  const api = { rpc } as unknown as FoundationAuthenticatedApi;

  it("reads each post's latest answer", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        available: true,
        terms_accepted: false,
        items: [{ post_id: post, granted: true, recorded_at: "2026-12-05T10:00:00+00:00" }],
      },
      error: null,
    });
    expect(await readMySocialShareChoices(api)).toEqual({
      available: true,
      termsAccepted: false,
      answers: { [post]: true },
    });
    expect(rpc).toHaveBeenCalledWith("list_my_post_social_share_choices", {}, { get: false });
  });

  it("hides the line when the read fails or carries extra fields", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect(await readMySocialShareChoices(api)).toBeNull();
    rpc.mockResolvedValueOnce({
      data: { available: true, terms_accepted: true, items: [], owner_id: post },
      error: null,
    });
    expect(await readMySocialShareChoices(api)).toBeNull();
  });
});
