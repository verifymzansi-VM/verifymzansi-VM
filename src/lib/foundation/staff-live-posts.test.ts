/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { readStaffLivePosts, staffLivePostsInput, takeDownPost } from "./staff-live-posts";
import { readStaffSellerFacts } from "./staff-seller-facts";

const rpc = vi.fn();
const api = { rpc } as unknown as FoundationAuthenticatedApi;
const id = "11111111-1111-4111-8111-111111111111";
const at = "2026-12-20T08:00:00+00:00";
beforeEach(() => vi.clearAllMocks());

const takeDown = {
  action: "take_down" as const,
  postId: id,
  revision: 4,
  reason: "Prohibited item for sale",
};

describe("live posts for staff", () => {
  it("lists an area's posts with their public pages", async () => {
    rpc.mockResolvedValue({
      data: {
        total: 26,
        page: 2,
        page_size: 25,
        items: [
          {
            id,
            kind: "event",
            area: "tourism_events",
            category: "events",
            title: "Jazz day",
            owner_name: "Z. Khumalo",
            mine: false,
            published_at: at,
            revision: 4,
            open_reports: 1,
          },
        ],
      },
      error: null,
    });
    const result = await readStaffLivePosts(api, {
      action: "list",
      area: "PROMOTIONS_EVENTS",
      query: "jazz",
      page: 2,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "get_frontend_staff_live_posts",
      { p_area: "tourism_events", p_query: "jazz", p_page: 2 },
      { get: false }
    );
    expect(result).toMatchObject({ total: 26, page: 2, pages: 2 });
    expect(result.posts[0]).toMatchObject({ href: `/tourism-events/${id}`, openReports: 1 });
  });

  it("takes a post down at the version shown", async () => {
    rpc.mockResolvedValue({
      data: { post_id: id, hold_id: id, status: "taken_down" },
      error: null,
    });
    await expect(takeDownPost(api, takeDown)).resolves.toEqual({ takenDown: true });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "take_down_frontend_post",
      { p_post: id, p_expected_revision: 4, p_reason: takeDown.reason },
      { get: false }
    );
  });

  it.each([
    [{ code: "42501", details: "independent_reviewer_required" }, 403, /Another staff member/],
    [{ code: "PT409" }, 409, /changed since the list/],
    [{ code: "42501" }, 403, /Staff access/],
  ])("explains a refusal %#", async (error, status, message) => {
    rpc.mockResolvedValue({ data: null, error });
    await expect(takeDownPost(api, takeDown)).rejects.toMatchObject({
      status,
      message: expect.stringMatching(message),
    });
  });

  it("refuses a short reason or an unknown area before asking the database", () => {
    expect(staffLivePostsInput.safeParse({ ...takeDown, reason: "short" }).success).toBe(false);
    expect(staffLivePostsInput.safeParse({ action: "list", area: "OTHER" }).success).toBe(false);
  });
});

describe("seller facts", () => {
  const facts = {
    joined_at: at,
    id_check: "accepted",
    live_posts: 2,
    rejections: 0,
    open_reports: 0,
    upheld_reports: 0,
    restrictions: 0,
    social_share: null,
  };
  it("reads the facts of the posts asked for", async () => {
    rpc.mockResolvedValue({ data: { items: [{ post_id: id, ...facts }] }, error: null });
    expect((await readStaffSellerFacts(api, [id])).get(id)).toEqual(facts);
  });
  it("leaves them out when the read fails or nothing is claimed", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    expect((await readStaffSellerFacts(api, [id])).size).toBe(0);
    rpc.mockClear();
    expect((await readStaffSellerFacts(api, [])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });
});
