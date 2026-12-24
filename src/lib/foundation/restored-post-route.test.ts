/** @vitest-environment node */
import { NextRequest, type NextResponse } from "next/server";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { handleRestoredOwnBusinesses, handleRestoredPostMutation } from "./restored-post-route";
import { listRestoredOwnerPosts } from "./restored-owner-posts";
import { createFoundationRouteContext } from "./request-route";
import { readFoundationAccountContext } from "./account-context";
import { createFoundationServiceApi } from "./service-api";
import { checkRateLimit } from "../utils/rate-limit";
vi.mock("./request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("./runtime-connection", () => ({ readFoundationRuntimeConnection: () => ({}) }));
vi.mock("./account-context", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readFoundationAccountContext: vi.fn(),
}));
vi.mock("./service-api", () => ({ createFoundationServiceApi: vi.fn() }));
vi.mock("./restored-owner-posts", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listRestoredOwnerPosts: vi.fn(),
}));
vi.mock("./marketplace-server", () => ({ restoredPublicDetail: vi.fn() }));
vi.mock("../utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture-client" }),
}));
const owner = "11111111-1111-4111-8111-111111111111",
  post = "22222222-2222-4222-8222-222222222222",
  receipt = "33333333-3333-4333-8333-333333333333",
  csrf = "c".repeat(64),
  rpc = vi.fn(),
  serviceRpc = vi.fn();
const mediaObject = "44444444-4444-4444-8444-444444444444";
const resolved = () => ({
  data: [{ object_id: mediaObject, object_key: `media/${post}`, kind: "image", state: "ready" }],
  error: null,
});
function body(extra = {}) {
  return {
    postRequestId: receipt,
    postingTerms: { version: "posting-v1", document_hash: "a".repeat(43) },
    termsAccepted: true,
    title: "Example native listing",
    description: "A sufficiently detailed native listing description.",
    price_zar: 10,
    category: "other_items",
    attributes: { brand: "Example" },
    province: "Gauteng",
    city: "Johannesburg",
    images: [`https://media.verifymzansi.com/media/${post}`],
    contactMethods: ["form"],
    ...extra,
  };
}
function request(value: unknown, valid = true) {
  return new NextRequest("https://verifymzansi.com/api/listings", {
    method: "POST",
    headers: {
      origin: "https://verifymzansi.com",
      cookie: `vm_csrf=${csrf}`,
      "content-type": "application/json",
      ...(valid ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(value),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false });
  vi.mocked(readFoundationAccountContext).mockResolvedValue({ account_id: owner } as Awaited<
    ReturnType<typeof readFoundationAccountContext>
  >);
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticate: async () => ({ rpc }),
    authenticateCaller: async () => ({
      api: { rpc },
      accountId: "00000000-0000-4000-8000-0000000000aa",
    }),
    respond: async (res: NextResponse) => res,
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
  vi.mocked(createFoundationServiceApi).mockReturnValue({
    rpc: serviceRpc,
  } as unknown as ReturnType<typeof createFoundationServiceApi>);
  serviceRpc.mockResolvedValue({ data: true, error: null });
  rpc.mockImplementation(async (name) =>
    name === "resolve_my_frontend_media"
      ? resolved()
      : {
          data: {
            id: post,
            status: "pending_moderation",
            revision: 6,
            original_id: post,
            edit_of: null,
          },
          error: null,
        }
  );
});
afterEach(() => vi.unstubAllEnvs());
it("binds validated form data to the verified owner and consumes one receipt once", async () => {
  const response = await handleRestoredPostMutation(
    request(body({ owner_id: post, role: "admin" })),
    "listings"
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id: post, status: "pending_moderation" });
  const staged = serviceRpc.mock.calls[0][1];
  expect(staged.p_owner).toBe(owner);
  expect(staged.p_request).toBe(receipt);
  expect(staged.p_digest).toMatch(/^[a-f0-9]{64}$/);
  expect(staged.p_payload).not.toHaveProperty("owner_id");
  expect(staged.p_payload).not.toHaveProperty("role");
  expect(staged.p_payload.media[0]).toMatchObject({ object_id: mediaObject });
  expect(staged.p_payload.media[0]).not.toHaveProperty("object_key");
  expect(rpc).toHaveBeenCalledWith(
    "consume_frontend_post_command",
    { p_request: receipt },
    { get: false }
  );
});
it("preserves the native verification refusal and performs no blind command retry", async () => {
  rpc.mockImplementation(async (name) =>
    name === "resolve_my_frontend_media"
      ? resolved()
      : {
          data: null,
          error: { code: "42501", details: "posting_verification_required" },
        }
  );
  const response = await handleRestoredPostMutation(request(body()), "listings");
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "verification_required" });
  expect(rpc.mock.calls.filter((c) => c[0] === "consume_frontend_post_command")).toHaveLength(1);
});
it("tells the seller the video's length and the limit when the database refuses it", async () => {
  rpc.mockImplementation(async (name) =>
    name === "resolve_my_frontend_media"
      ? resolved()
      : { data: null, error: { code: "22023", details: "video_too_long", hint: "90/60" } }
  );
  const response = await handleRestoredPostMutation(request(body()), "listings");
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({
    error: "Your video is 1 min 30 s; the limit is 1 minute",
    reason: "video_length",
  });
});
it("explains the 12-month event limit and keeps the general message for other refusals", async () => {
  const refuse = (error: { code: string; details?: string }) =>
    rpc.mockImplementation(async (name) =>
      name === "resolve_my_frontend_media" ? resolved() : { data: null, error }
    );
  refuse({ code: "22023", details: "event_too_far_ahead" });
  const far = await handleRestoredPostMutation(request(body()), "listings");
  expect(far.status).toBe(422);
  expect(await far.json()).toMatchObject({
    error: "Events can start at most 12 months ahead.",
    reason: "event_too_far_ahead",
  });
  refuse({ code: "22023", details: "invalid category" });
  const other = await handleRestoredPostMutation(request(body()), "listings");
  expect(other.status).toBe(422);
  expect(await other.json()).toMatchObject({
    error: "Check the category, dates, media and posting allowance before submitting",
    reason: "invalid_post",
  });
});
it("explains an edit of a post in review and a blocked duplicate event", async () => {
  const refuse = (error: { code: string; details?: string; message?: string }) =>
    rpc.mockImplementation(async (name) =>
      name === "resolve_my_frontend_media" ? resolved() : { data: null, error }
    );
  refuse({ code: "PT409", message: "post cannot be edited now" });
  const inReview = await handleRestoredPostMutation(request(body()), "listings");
  expect(inReview.status).toBe(409);
  expect(await inReview.json()).toMatchObject({
    error: "You can edit this post after it has been reviewed.",
    reason: "post_in_review",
  });
  refuse({ code: "PT409", details: "duplicate_event", message: "matching event exists" });
  const duplicate = await handleRestoredPostMutation(request(body()), "listings");
  expect(await duplicate.json()).toMatchObject({
    error: "A matching event is already pending or live on your account; edit that event instead",
    reason: "duplicate_event",
  });
  refuse({ code: "PT409", message: "post changed; reload before saving" });
  const changed = await handleRestoredPostMutation(request(body()), "listings");
  expect(await changed.json()).toMatchObject({ reason: "post_changed" });
});
it("validates fields and CSRF before staging a command", async () => {
  expect((await handleRestoredPostMutation(request(body(), false), "listings")).status).toBe(403);
  const invalid = await handleRestoredPostMutation(request(body({ title: "x" })), "listings");
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toMatchObject({
    issues: expect.arrayContaining([expect.objectContaining({ path: "title" })]),
  });
  expect(serviceRpc).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
it("requires a loaded revision for an edit and stages the route's target only", async () => {
  expect((await handleRestoredPostMutation(request(body()), "listings", post)).status).toBe(422);
  expect(serviceRpc).not.toHaveBeenCalled();
  const response = await handleRestoredPostMutation(
    request(body({ expectedRevision: 9, termsAccepted: false, target_id: owner })),
    "listings",
    post
  );
  expect(response.status).toBe(200);
  expect(checkRateLimit).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: "listing_update" })
  );
  expect(serviceRpc.mock.calls[0][1].p_payload).toMatchObject({
    target_id: post,
    expected_revision: 9,
    terms_accepted: false,
  });
});
it("returns an uncertain outcome without replaying either mutation", async () => {
  rpc.mockImplementation(async (name) => {
    if (name === "resolve_my_frontend_media") return resolved();
    throw new Error("response lost");
  });
  expect((await handleRestoredPostMutation(request(body()), "listings")).status).toBe(503);
  expect(serviceRpc).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.filter((c) => c[0] === "consume_frontend_post_command")).toHaveLength(1);
});

it("lists only the member's own businesses for the Link to Business choice (finding 215)", async () => {
  const row = (id: string, title: string, extra = {}) => ({
    id,
    status: "live",
    edit_of: null,
    content: { title },
    ...extra,
  });
  vi.mocked(listRestoredOwnerPosts).mockResolvedValue([
    row(post, "Nomsa Kitchen"),
    row(receipt, "Old shop", { status: "archived" }),
    row(mediaObject, "Pending edit", { edit_of: post }),
  ] as unknown as Awaited<ReturnType<typeof listRestoredOwnerPosts>>);
  const res = await handleRestoredOwnBusinesses(
    new NextRequest("https://verifymzansi.com/api/businesses?mine=true")
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    businesses: [{ id: post, business_name: "Nomsa Kitchen" }],
  });
  expect(listRestoredOwnerPosts).toHaveBeenCalledWith(expect.anything(), "business");
});
