import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { parseStaffModerationQueue, readStaffModerationQueue } from "./staff-moderation-queue";
import { FoundationStaffReadError } from "./staff-read";
import { readStaffCopyFacts } from "./staff-copy-facts";
import { readStaffSellerFacts, type StaffSellerFacts } from "./staff-seller-facts";

vi.mock("./staff-copy-facts", () => ({ readStaffCopyFacts: vi.fn() }));
vi.mock("./staff-seller-facts", () => ({ readStaffSellerFacts: vi.fn() }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const staff = uuid(1);
const owner = uuid(2);
const at = "2026-11-10T08:00:00+02:00";
const later = "2026-11-10T09:00:00+02:00";
type Kind = "listing" | "business" | "event";
type Area = "market" | "business" | "tourism_events";

const ownerPost = (
  id: string,
  kind: Kind,
  area: Area,
  overrides: Record<string, unknown> = {}
) => ({
  id,
  kind,
  area,
  category: "vehicles",
  activity: null,
  status: "pending_moderation",
  status_reason: null,
  revision: 3,
  edit_of: null,
  created_at: at,
  updated_at: at,
  published_at: null,
  expires_at: null,
  content: {
    title: "Reviewed title",
    description: "Reviewed description",
    province_id: null,
    city_id: null,
    locality_label: null,
  },
  listing:
    kind === "listing"
      ? {
          price_mode: "amount",
          price_cents: 1000,
          price_negotiable: false,
          attributes: {},
          attributes_version: 1,
        }
      : null,
  business_type: null,
  event_window:
    kind === "event" ? { starts_at: at, ends_at: later, timezone: "Africa/Johannesburg" } : null,
  contact_channels: null,
  media: [],
  frontend: { data: {}, media: [] },
  contacts: {},
  pending_edit: null,
  ...overrides,
});
const summary = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: uuid(100 + n),
  kind: "listing" as Kind,
  area: "market" as Area,
  category: "vehicles",
  title: "Summary title",
  created_at: at,
  updated_at: later,
  revision: 3,
  edit_of: null as string | null,
  owner_id: null as string | null,
  owner_name: null as string | null,
  claim: null as unknown,
  review: null as unknown,
  live: null as unknown,
  ...overrides,
});
const myClaim = {
  mine: true,
  holderName: "You",
  expiresAt: later,
  generation: "7",
  nonce: uuid(9),
};
const otherClaim = {
  mine: false,
  holderName: "Another reviewer",
  expiresAt: later,
  generation: null,
  nonce: null,
};
const claimed = (n: number, kind: Kind = "listing", area: Area = "market") =>
  summary(n, {
    kind,
    area,
    owner_id: owner,
    owner_name: "Thando D.",
    claim: myClaim,
    review: ownerPost(uuid(100 + n), kind, area),
  });
const queue = (items: unknown[], overrides: Record<string, unknown> = {}) => ({
  account_id: staff,
  total: items.length,
  my_claims: 0,
  items,
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readStaffCopyFacts).mockResolvedValue(new Map());
  vi.mocked(readStaffSellerFacts).mockResolvedValue(new Map());
});

describe("parseStaffModerationQueue", () => {
  it("shows an unclaimed row as a summary without review data or fences", () => {
    const row = summary(1, { claim: otherClaim });
    const result = parseStaffModerationQueue(queue([row], { total: 40, my_claims: 2 }), staff);
    expect(result.totalWaiting).toBe(40);
    expect(result.myClaims).toBe(2);
    expect(result.failedAreas).toEqual([]);
    expect(result.allItems).toHaveLength(1);
    const [item] = result.allItems;
    expect(item).toMatchObject({
      id: row.id,
      title: "Summary title",
      status: "pending_moderation",
      area: "MZANSI_MARKET",
      areaLabel: "Mzansi Market",
      contentType: "listing",
      itemType: "Listing",
      isEditRequest: false,
    });
    expect(item).not.toHaveProperty("foundation");
    expect(item).not.toHaveProperty("owner_id");
    expect(result.claims).toEqual({
      [`listing:${row.id}`]: { mine: false, holderName: "Another reviewer", expiresAt: later },
    });
  });

  it("falls back to a neutral title when an unclaimed row has none", () => {
    const result = parseStaffModerationQueue(queue([summary(2, { title: null })]), staff);
    expect(result.allItems[0]!.title).toBe("Untitled post");
  });

  it("gives the reviewer's own claim the full review data and exact fences", () => {
    const row = claimed(3);
    const [item] = parseStaffModerationQueue(queue([row]), staff).allItems;
    expect(item).toMatchObject({
      id: row.id,
      title: "Reviewed title",
      description: "Reviewed description",
      owner_id: owner,
      owner_name: "Thando D.",
      status: "pending_moderation",
      foundation: { expectedRevision: 3, claimGeneration: "7", claimNonce: uuid(9) },
    });
  });

  it("shows an edit request beside the live post it would change", () => {
    const liveId = uuid(50);
    const row = summary(4, {
      kind: "business",
      area: "business",
      edit_of: liveId,
      owner_id: owner,
      claim: myClaim,
      review: ownerPost(uuid(104), "business", "business", { edit_of: liveId }),
      live: ownerPost(liveId, "business", "business", {
        status: "live",
        content: { ...ownerPost(liveId, "business", "business").content, title: "Live title" },
      }),
    });
    const result = parseStaffModerationQueue(queue([row]), staff);
    const [item] = result.allItems;
    expect(item).toMatchObject({
      itemType: "Business edit",
      isEditRequest: true,
      targetId: liveId,
      current_snapshot: { id: liveId, title: "Live title" },
    });
    expect(item!.change_summary).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "title" })])
    );
    expect(Object.keys(result.claims)).toEqual([`content_edit:${row.id}`]);
  });

  it.each([
    ["listing", "market", "Listing", "Mzansi Market", "listing"],
    ["business", "business", "Business", "Mzansi Business", "business"],
    ["business", "tourism_events", "Tourism business", "Tourism & Events", "business"],
    ["event", "tourism_events", "Event", "Tourism & Events", "promotion"],
  ] as const)("labels a %s in %s as %s", (kind, area, itemType, areaLabel, contentType) => {
    const row = summary(5, { kind, area, claim: otherClaim });
    const result = parseStaffModerationQueue(queue([row]), staff);
    expect(result.allItems[0]).toMatchObject({ itemType, areaLabel, contentType });
    expect(Object.keys(result.claims)).toEqual([`${contentType}:${row.id}`]);
  });

  it.each([
    ["a queue for another staff account", () => queue([summary(6)], { account_id: uuid(8) })],
    ["the same row twice", () => queue([summary(7), summary(7)])],
    ["a listing outside the market", () => queue([summary(8, { area: "business" })])],
    ["a business in the market", () => queue([summary(9, { kind: "business" })])],
    ["an event outside tourism", () => queue([summary(10, { kind: "event", area: "business" })])],
    [
      "review data without the reviewer's claim",
      () => queue([{ ...claimed(11), claim: otherClaim }]),
    ],
    ["review data without an owner", () => queue([{ ...claimed(12), owner_id: null }])],
    [
      "review data for another revision",
      () =>
        queue([
          { ...claimed(13), review: ownerPost(uuid(113), "listing", "market", { revision: 4 }) },
        ]),
    ],
    [
      "review data for another post",
      () => queue([{ ...claimed(14), review: ownerPost(uuid(99), "listing", "market") }]),
    ],
    [
      "review data no longer pending",
      () =>
        queue([
          { ...claimed(15), review: ownerPost(uuid(115), "listing", "market", { status: "live" }) },
        ]),
    ],
    ["an owner on an unclaimed summary", () => queue([summary(16, { owner_id: owner })])],
    [
      "a live post without review data",
      () => queue([summary(17, { live: ownerPost(uuid(50), "listing", "market") })]),
    ],
    [
      "a live post that is not the edit target",
      () =>
        queue([
          {
            ...claimed(18),
            edit_of: uuid(50),
            review: ownerPost(uuid(118), "listing", "market", { edit_of: uuid(50) }),
            live: ownerPost(uuid(51), "listing", "market", { status: "live" }),
          },
        ]),
    ],
  ])("refuses %s", (_label, input) => {
    const failure = (() => {
      try {
        parseStaffModerationQueue(input(), staff);
      } catch (error) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(FoundationStaffReadError);
    expect(failure).toMatchObject({ status: 503 });
  });

  it.each([
    ["a held claim without its fence", { claim: { ...myClaim, nonce: null } }],
    ["another reviewer's claim with a fence", { claim: { ...otherClaim, generation: "3" } }],
    [
      "a generation beyond the database range",
      { claim: { ...myClaim, generation: "9223372036854775808" } },
    ],
    ["an unknown area", { area: "mall" }],
    ["an extra field", { owner_email: "owner@example.test" }],
  ])("rejects a row with %s", (_label, overrides) => {
    expect(() => parseStaffModerationQueue(queue([summary(19, overrides)]), staff)).toThrow(
      ZodError
    );
  });

  it("rejects more than twenty claims held by one reviewer", () => {
    expect(() => parseStaffModerationQueue(queue([], { my_claims: 21 }), staff)).toThrow(ZodError);
  });
});

describe("readStaffModerationQueue", () => {
  const rpc = vi.fn();
  const api = { rpc } as unknown as FoundationAuthenticatedApi;

  it("reads up to fifty rows for the signed-in reviewer", async () => {
    rpc.mockResolvedValueOnce({ data: queue([summary(20)]), error: null });
    await expect(readStaffModerationQueue(api, staff)).resolves.toMatchObject({ totalWaiting: 1 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "get_frontend_staff_moderation_queue",
      { p_limit: 50 },
      { get: false }
    );
  });

  it("asks the database for one area when given, so its limit is per area", async () => {
    rpc.mockResolvedValueOnce({ data: queue([]), error: null });
    await readStaffModerationQueue(api, staff, "business");
    expect(rpc).toHaveBeenLastCalledWith(
      "get_frontend_staff_moderation_queue",
      { p_area: "business", p_limit: 50 },
      { get: false }
    );
  });

  it("asks for copy facts only of the listings the reviewer holds, and attaches them", async () => {
    const facts = {
      copied_from: { id: uuid(50), title: "Source", status: "live" },
    };
    vi.mocked(readStaffCopyFacts).mockResolvedValueOnce(new Map([[uuid(101), facts]]));
    rpc.mockResolvedValueOnce({
      data: queue(
        [
          claimed(1),
          summary(2, { claim: otherClaim }),
          summary(3),
          claimed(4, "business", "business"),
        ],
        { my_claims: 2 }
      ),
      error: null,
    });
    const read = await readStaffModerationQueue(api, staff);
    expect(readStaffCopyFacts).toHaveBeenCalledExactlyOnceWith(api, [uuid(101)]);
    expect(read.allItems.find((i) => i.id === uuid(101))?.copy_facts).toEqual(facts);
    expect(read.allItems.find((i) => i.id === uuid(102))?.copy_facts).toBeUndefined();
  });

  it("asks for seller facts of every kind of post the reviewer holds, and attaches them", async () => {
    const facts: StaffSellerFacts = {
      joined_at: "2026-11-01T08:00:00+00:00",
      id_check: "accepted",
      live_posts: 2,
      rejections: 0,
      open_reports: 0,
      upheld_reports: 0,
      restrictions: 0,
      social_share: true,
    };
    vi.mocked(readStaffSellerFacts).mockResolvedValueOnce(new Map([[uuid(104), facts]]));
    rpc.mockResolvedValueOnce({
      data: queue(
        [claimed(1), summary(2, { claim: otherClaim }), claimed(4, "business", "business")],
        { my_claims: 2 }
      ),
      error: null,
    });
    const read = await readStaffModerationQueue(api, staff);
    expect(readStaffSellerFacts).toHaveBeenCalledExactlyOnceWith(api, [uuid(101), uuid(104)]);
    expect(read.allItems.find((i) => i.id === uuid(104))?.seller_facts).toEqual(facts);
    expect(read.allItems.find((i) => i.id === uuid(101))?.seller_facts).toBeUndefined();
  });

  describe("video lengths", () => {
    const video = (n: number) => ({
      object_id: uuid(300 + n),
      object_key: `media/${uuid(400 + n)}`,
      kind: "video",
      state: "ready",
      purpose: "video",
      position: 0,
      width: null,
      height: null,
      focal_x: null,
      focal_y: null,
    });
    const withVideo = (n: number, kind: Kind, area: Area) =>
      summary(n, {
        kind,
        area,
        owner_id: owner,
        claim: myClaim,
        review: ownerPost(uuid(100 + n), kind, area, { media: [video(n)] }),
      });
    const lengthsCall = (answer: unknown, held: unknown = { data: [], error: null }) => {
      rpc.mockResolvedValueOnce({
        data: queue(
          [
            withVideo(1, "listing", "market"),
            claimed(2),
            withVideo(3, "event", "tourism_events"),
            summary(4, { claim: otherClaim }),
          ],
          { my_claims: 3 }
        ),
        error: null,
      });
      rpc.mockResolvedValueOnce(held);
      // Withheld videos (a post taken down): none here.
      rpc.mockResolvedValueOnce({ data: [], error: null });
      rpc.mockResolvedValueOnce(answer);
      return readStaffModerationQueue(api, staff);
    };
    const item = (read: Awaited<ReturnType<typeof readStaffModerationQueue>>, n: number) =>
      read.allItems.find((i) => i.id === uuid(100 + n));

    it("asks only for held posts with a video; whole seconds in media order, each kind's limit", async () => {
      const read = await lengthsCall({
        data: [
          { post_id: uuid(101), duration_ms: 95_999 },
          { post_id: uuid(103), duration_ms: null },
          { post_id: uuid(103), duration_ms: 1 },
        ],
        error: null,
      });
      expect(rpc).toHaveBeenLastCalledWith(
        "get_frontend_staff_video_lengths",
        { p_posts: [uuid(101), uuid(103)] },
        { get: false }
      );
      expect(item(read, 1)?.video_lengths).toEqual({
        limitSeconds: 120,
        videos: [{ seconds: 95 }],
      });
      expect(item(read, 3)?.video_lengths).toEqual({
        limitSeconds: 60,
        videos: [{ seconds: null }, { seconds: 0 }],
      });
      expect(item(read, 2)?.video_lengths).toBeUndefined();
    });

    it("marks a post whose video the server still converts, and plays it through the signed-in route", async () => {
      const read = await lengthsCall(
        { data: [], error: null },
        {
          data: [
            {
              post_id: uuid(101),
              object_key: `media/${uuid(901)}`,
              state: "processing",
            },
          ],
          error: null,
        }
      );
      expect(rpc).toHaveBeenCalledWith(
        "held_videos",
        { p_posts: [uuid(101), uuid(103)] },
        { get: false }
      );
      expect(item(read, 1)?.video_status).toBe("processing");
      expect(item(read, 3)?.video_status).toBeUndefined();
    });

    it("asks nothing when the reviewer holds no post with a video", async () => {
      rpc.mockResolvedValueOnce({ data: queue([claimed(1)], { my_claims: 1 }), error: null });
      await readStaffModerationQueue(api, staff);
      expect(rpc).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a refused read", { data: null, error: { code: "42501" } }],
      [
        "an unexpected shape",
        {
          data: [{ post_id: uuid(101), object_key: `media/${uuid(401)}`, duration_ms: 1000 }],
          error: null,
        },
      ],
      [
        "a length over the limit",
        { data: [{ post_id: uuid(101), duration_ms: 121_000 }], error: null },
      ],
    ])("leaves the lengths out after %s, without failing the queue", async (_case, answer) => {
      const read = await lengthsCall(answer);
      expect(read.allItems).toHaveLength(4);
      expect(read.allItems.every((i) => i.video_lengths === undefined)).toBe(true);
    });
  });

  // Deliberately pins today's behaviour: this reader treats EVERY 42501 as a
  // second-factor refusal (mfaRequired), whatever the message says, so a lost
  // role also sends staff to re-verify first. Change this test only together
  // with the reader if it ever tells the two refusals apart.
  it.each([
    ["42501", 403, true],
    ["XX000", 503, false],
  ])("maps database error %s to %i", async (code, status, mfaRequired) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code } });
    const failure = await readStaffModerationQueue(api, staff).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(FoundationStaffReadError);
    expect(failure).toMatchObject({ status, mfaRequired });
  });
});
