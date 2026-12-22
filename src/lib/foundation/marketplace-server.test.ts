/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicPostCoreSchema } from "./public-post-contract";
import { toPublicVerification } from "../business-verification/public";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./server-public", () => ({ foundationServerPublicApi: () => ({ rpc }) }));
import {
  restoredOrganisationDirectory,
  restoredHomeCollection,
  restoredProgrammeShowcases,
  restoredListingDetail,
  restoredPublicDetail,
  restoredEventHostBusiness,
  restoredSharePreview,
  resetPublicDetailMemoryForTests,
} from "./marketplace-server";

// Not about view and like totals: no totals read (post-engagement.test.ts tests it).
vi.mock("@/lib/foundation/post-engagement", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readFoundationPostEngagement: async () => new Map(),
}));
afterEach(() => {
  vi.clearAllMocks();
  resetPublicDetailMemoryForTests();
});

it("treats malformed detail identifiers as missing pages without a database request", async () => {
  expect(await restoredPublicDetail("not-a-post")).toBeNull();
  expect(await restoredPublicDetail("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

it("maps only listed organisations whose public detail link still resolves", async () => {
  const entry = {
    slug: "local-org",
    name: "Local organisation",
    organisation_type: "ngo",
    service_area: null,
    province: "gp",
    logo_object_key: null,
    programme_status: "active_paid",
    live_businesses: 1,
    accepting_applications: true,
    on_strip: true,
    on_home: true,
  };
  const detail = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
    slug: entry.slug,
    name: entry.name,
    organisation_type: entry.organisation_type,
    description: "Public programme",
    programme_description: null,
    service_area: null,
    province: "gp",
    website: null,
    public_email: null,
    public_phone: null,
    logo_object_key: null,
    programme_status: "active_paid",
    accepting_applications: true,
    affiliation_wording: "Member of",
    live_businesses: 1,
    programmes: [],
  };
  rpc.mockImplementation(async (name: string, args?: { p_slug: string }) => ({
    data:
      name === "public_organisation_directory"
        ? [entry, { ...entry, slug: "ended-org" }]
        : args?.p_slug === entry.slug
          ? detail
          : null,
    error: null,
  }));
  const rows = await restoredOrganisationDirectory();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: detail.id,
    slug: entry.slug,
    on_strip: true,
    on_home: true,
    programmes: [],
  });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "public_organisation_directory",
    "get_public_organisation",
    "get_public_organisation",
  ]);
});

function mockLivePost(id: string) {
  const post = {
    id,
    kind: "listing",
    area: "market",
    category: "electronics",
    activity: null,
    title: "Fixture",
    description: null,
    price_mode: "amount",
    price_cents: "100",
    price_negotiable: false,
    province: "gp",
    city: "gp_johannesburg",
    locality: "Johannesburg",
    condition: "good",
    published_at: "2026-10-16T12:00:00Z",
    visible_until: "2027-01-01T00:00:00Z",
    event_window: null,
    media: [],
    seller: { public_name: "Tester T.", avatar_object_key: null, identity_verified: true },
  };
  rpc.mockImplementation(async (name: string) => {
    if (name === "get_public_post") return { data: post, error: null };
    if (name === "get_public_contact_channels") return { data: ["call", "whatsapp"], error: null };
    if (name === "search_post_cards")
      return {
        data: {
          items: [
            {
              ...publicPostCoreSchema.strip().parse(post),
              summary: "",
              score: null,
              preview: { image_key: null, video_key: null },
              presentation: {
                business_type: null,
                event_window: null,
                frontend: { data: {}, media: [] },
              },
            },
          ],
          total: 1,
          next_cursor: null,
          sort: "newest",
          facets: { categories: {} },
          presentation_contract: "restored-public-v1",
        },
        error: null,
      };
    throw new Error(`Unexpected public read ${name}`);
  });
}

it("preserves selected public contact methods without putting a phone number in the page", async () => {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
  mockLivePost(id);
  const row = await restoredListingDetail(id);
  expect(row?.contact_methods).toEqual(["call", "whatsapp"]);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "get_public_post",
    "get_public_frontend_business_seen",
    "get_public_contact_channels",
    "search_post_cards",
  ]);
  expect(JSON.stringify(row)).not.toContain("+27");
});

it("remembers a live post's public detail for 30 s, never a missing post or a failed read", async () => {
  vi.useFakeTimers();
  try {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";
    mockLivePost(id);
    const first = await restoredPublicDetail(id);
    const reads = rpc.mock.calls.length;
    // Each visit gets its own copy: one visit cannot change another's.
    first!.title = "Changed by one visit";
    expect((await restoredPublicDetail(id))?.title).toBe("Fixture");
    expect(rpc.mock.calls.length).toBe(reads);

    // Removed, suspended or expired: gone from its page once the 30 s pass.
    vi.advanceTimersByTime(30_001);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await restoredPublicDetail(id)).toBeNull();
    // A missing answer is not kept: the next visit reads again.
    expect(await restoredPublicDetail(id)).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);

    // A failed read is not kept either.
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { message: "Synthetic outage" } });
    await expect(restoredPublicDetail(id)).rejects.toThrow();
    mockLivePost(id);
    expect((await restoredPublicDetail(id))?.title).toBe("Fixture");
  } finally {
    vi.useRealTimers();
  }
});

describe("home rows", () => {
  const ids = Array.from(
    { length: 20 },
    (_, n) => `aaaaaaaa-aaaa-4aaa-8aaa-0000000001${String(n).padStart(2, "0")}`
  );
  const mockLivePosts = () =>
    rpc.mockResolvedValue({
      data: {
        presentation_contract: "restored-public-v1",
        items: ids.map((id) => ({
          id,
          kind: "listing",
          area: "market",
          category: "electronics",
          activity: null,
          title: `Post ${id}`,
          summary: "",
          price_mode: "amount",
          price_cents: "1000",
          price_negotiable: false,
          province: "gp",
          city: "gp_johannesburg",
          locality: "Soweto",
          condition: "good",
          score: null,
          published_at: "2026-12-01T10:00:00+00:00",
          preview: { image_key: null, video_key: null },
          presentation: { business_type: null, event_window: null },
        })),
        next_cursor: null,
        total: ids.length,
        facets: { categories: {} },
        sort: "newest",
      },
      error: null,
    });

  it("gives every live post equal turns from one database read a minute", async () => {
    mockLivePosts();
    const visits = 2000;
    const shown = new Map<string, number>();
    const first = new Map<string, number>();
    for (let n = 0; n < visits; n++) {
      const { data } = await restoredHomeCollection("listings");
      const row = data!.map((post) => String(post.id));
      expect(new Set(row).size).toBe(8);
      first.set(row[0]!, (first.get(row[0]!) ?? 0) + 1);
      for (const id of row) shown.set(id, (shown.get(id) ?? 0) + 1);
    }
    expect(rpc).toHaveBeenCalledTimes(1);
    // 8 of 20 places: each post is on about 40% of visits, and first on about 5%.
    for (const id of ids) {
      expect(shown.get(id)! / visits).toBeGreaterThan(0.33);
      expect(shown.get(id)! / visits).toBeLessThan(0.47);
      expect(first.get(id)! / visits).toBeGreaterThan(0.02);
      expect(first.get(id)! / visits).toBeLessThan(0.09);
    }
  });

  it("does not remember a failed read", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Synthetic outage" } });
    expect((await restoredHomeCollection("listings")).data).toBeNull();
    mockLivePosts();
    expect((await restoredHomeCollection("listings")).data).toHaveLength(8);
  });
});

it("isolates unavailable home previews and optional programme feeds from the page shell", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Synthetic provider outage" } });
  await expect(restoredHomeCollection("listings")).resolves.toEqual({
    data: null,
    error: { message: "Posts could not be loaded" },
  });
  await expect(restoredProgrammeShowcases("home")).resolves.toEqual([]);
});

describe("event host business", () => {
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-000000000001";
  const business = {
    id,
    kind: "business",
    area: "business",
    category: "food",
    activity: null,
    title: "Fixture Kitchen",
    description: null,
    price_mode: null,
    price_cents: null,
    price_negotiable: false,
    province: "gp",
    city: "gp_johannesburg",
    locality: "Soweto",
    condition: null,
    published_at: "2026-10-16T12:00:00Z",
    visible_until: "2027-01-01T00:00:00Z",
    event_window: null,
    media: [],
    seller: { public_name: "Tester T.", avatar_object_key: null, identity_verified: true },
  };
  const cards = (post: typeof business) => ({
    items: [
      {
        ...publicPostCoreSchema.strip().parse(post),
        summary: "",
        score: null,
        preview: { image_key: null, video_key: null },
        presentation: {
          business_type: "home_business",
          event_window: null,
          frontend: {
            data: {},
            media: [
              {
                purpose: "logo",
                position: 0,
                object_key: "media/cccccccc-cccc-4ccc-8ccc-000000000001",
                width: 200,
                height: 200,
              },
            ],
          },
        },
      },
    ],
    total: 1,
    next_cursor: null,
    sort: "newest",
    facets: { categories: {} },
    presentation_contract: "restored-public-v1",
  });
  const seen = [
    {
      business_id: id,
      verified_at: "2026-10-01T10:00:00Z",
      expires_at: "2027-10-01T10:00:00Z",
      method: "visit",
      city: "Soweto",
    },
  ];
  const cipc = [
    {
      business_id: id,
      verified_at: "2026-10-02T10:00:00Z",
      expires_at: "2027-10-02T10:00:00Z",
      registration_number: "2020/123456/07",
      registered_name: "Fixture Kitchen (Pty) Ltd",
      role: "director",
      position: "Director",
      office: {
        suburb: "Orlando",
        city: "Soweto",
        province: "Gauteng",
        streetLines: ["1 Vilakazi St"],
      },
    },
  ];
  function reads(overrides: Record<string, () => { data: unknown; error: unknown }> = {}) {
    rpc.mockImplementation(async (name: string) => {
      if (overrides[name]) return overrides[name]();
      if (name === "get_public_post") return { data: business, error: null };
      if (name === "get_public_contact_channels") return { data: ["form"], error: null };
      if (name === "search_post_cards") return { data: cards(business), error: null };
      if (name === "get_public_frontend_business_seen") return { data: seen, error: null };
      if (name === "get_public_frontend_business_cipc") return { data: cipc, error: null };
      throw new Error(`Unexpected public read ${name}`);
    });
  }

  it("returns only the card's fields of a publicly live business, with sticker expiry", async () => {
    reads();
    const host = await restoredEventHostBusiness(id);
    expect(host).toEqual({
      id,
      owner_id: null,
      business_name: "Fixture Kitchen",
      logo_url: expect.stringContaining("media/cccccccc-cccc-4ccc-8ccc-000000000001"),
      cipc_verified_at: "2026-10-02T10:00:00Z",
      cipc_expires_at: "2027-10-02T10:00:00Z",
      seen_verified_at: "2026-10-01T10:00:00Z",
      seen_expires_at: "2027-10-01T10:00:00Z",
      seen_method: "visit",
      seen_city: "Soweto",
      owner_verified_role: "director",
      owner_position_title: "Director",
    });
    // No registration number, registered name or office reaches the event page.
    expect(JSON.stringify(host)).not.toMatch(/2020\/123456|Pty|Vilakazi|Orlando/);
    // The stickers stay visible through the page's own expiry recheck.
    expect(toPublicVerification(host!, Date.parse("2026-11-08T00:00:00Z"))).toMatchObject({
      cipc_verified_at: "2026-10-02T10:00:00Z",
      seen_verified_at: "2026-10-01T10:00:00Z",
    });
  });

  it("returns no card when the business is not publicly live or is not a business", async () => {
    reads({ get_public_post: () => ({ data: null, error: null }) });
    expect(await restoredEventHostBusiness(id)).toBeNull();
    reads({
      get_public_post: () => ({
        data: { ...business, kind: "listing", area: "market", price_mode: "on_request" },
        error: null,
      }),
    });
    expect(await restoredEventHostBusiness(id)).toBeNull();
    reads({
      search_post_cards: () => ({ data: { ...cards(business), items: [], total: 0 }, error: null }),
    });
    expect(await restoredEventHostBusiness(id)).toBeNull();
  });

  it("returns no card when a public read fails, so the event page still renders", async () => {
    reads({ get_public_post: () => ({ data: null, error: { message: "outage" } }) });
    expect(await restoredEventHostBusiness(id)).toBeNull();
    reads({
      get_public_frontend_business_cipc: () => ({ data: null, error: { message: "outage" } }),
    });
    expect(await restoredEventHostBusiness(id)).toBeNull();
    reads({ get_public_frontend_business_seen: () => ({ data: [{ bad: true }], error: null }) });
    expect(await restoredEventHostBusiness(id)).toBeNull();
  });

  it("link preview: gives only the card's fields of a public post, without a contact read", async () => {
    const tourism = {
      ...business,
      area: "tourism_events",
      category: "tourism_hospitality",
      description: "Private-looking description that the card never shows",
      media: [
        {
          purpose: "cover",
          position: 0,
          object_key: "media/dddddddd-dddd-4ddd-8ddd-000000000001",
          kind: "image",
          width: 1200,
          height: 800,
          focal_x: null,
          focal_y: null,
        },
        {
          purpose: "video",
          position: 0,
          object_key: "media/dddddddd-dddd-4ddd-8ddd-000000000002",
          kind: "video",
          width: null,
          height: null,
          focal_x: null,
          focal_y: null,
        },
      ],
    };
    reads({ get_public_post: () => ({ data: tourism, error: null }) });
    const card = await restoredSharePreview("business", id);
    expect(card).toEqual({
      title: "Fixture Kitchen",
      tourism: true,
      location_city: "Soweto",
      location_province: "Gauteng",
      price_cents: null,
      video_thumbnail: expect.stringMatching(/\/media\/dddddddd-dddd-4ddd-8ddd-000000000001$/),
      has_video: true,
    });
    expect(JSON.stringify(card)).not.toMatch(/Tester|Private-looking|cccccccc/);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_public_post", "search_post_cards"]);
  });

  it("link preview: no card for another kind, or a post that is not publicly live", async () => {
    reads();
    expect(await restoredSharePreview("listing", id)).toBeNull();
    expect(await restoredSharePreview("event", id)).toBeNull();
    // Another kind stops after the post read.
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_public_post", "get_public_post"]);
    reads({ get_public_post: () => ({ data: null, error: null }) });
    expect(await restoredSharePreview("business", id)).toBeNull();
    reads({
      search_post_cards: () => ({ data: { ...cards(business), items: [], total: 0 }, error: null }),
    });
    expect(await restoredSharePreview("business", id)).toBeNull();
    vi.clearAllMocks();
    expect(await restoredSharePreview("business", "not-a-post")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("link preview: a failed read is an error, not a missing post", async () => {
    reads({ get_public_post: () => ({ data: null, error: { message: "outage" } }) });
    await expect(restoredSharePreview("business", id)).rejects.toThrow();
  });

  it("asks nothing for a missing or malformed business id", async () => {
    for (const value of [null, undefined, "", "business-1", 42]) {
      expect(await restoredEventHostBusiness(value)).toBeNull();
    }
    expect(rpc).not.toHaveBeenCalled();
  });
});
