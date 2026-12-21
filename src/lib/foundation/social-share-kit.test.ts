/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSocialShareKit } from "./social-share-kit";
import type { FoundationPublicApi } from "./public-api";

vi.mock("server-only", () => ({}));
const { readRestoredPublicDetail } = vi.hoisted(() => ({ readRestoredPublicDetail: vi.fn() }));
vi.mock("./marketplace-read", () => ({ readRestoredPublicDetail }));

const api = {} as FoundationPublicApi;
const ID = "11111111-1111-4111-8111-111111111111";
const key = (n: number) => `media/0000000${n}-0000-4000-8000-000000000000`;
const image = (purpose: "cover" | "gallery" | "logo", position: number, n: number) => ({
  purpose,
  position,
  object_key: key(n),
  kind: "image" as const,
  width: 1080,
  height: 1350,
  focal_x: null,
  focal_y: null,
});
const base = {
  id: ID,
  kind: "listing",
  area: "market",
  category: "home_lifestyle",
  activity: null,
  title: "Ridges Village - cabin stay",
  price_mode: "amount",
  price_negotiable: false,
  price_cents: "85000",
  province: "kzn",
  city: "kzn_richards_bay",
  locality: "Richards Bay",
  condition: "good",
  published_at: "2026-12-01T08:00:00+00:00",
  description: "A description.",
  visible_until: "2026-12-31T08:00:00+00:00",
  event_window: null,
  seller: { public_name: "Thando D.", avatar_object_key: null, identity_verified: true },
  contact_channels: [],
  business_type: "",
  frontend: { data: {}, media: [] },
  engagement: null,
};

beforeEach(() => vi.clearAllMocks());

describe("readSocialShareKit", () => {
  it("lists the public photos (cover first, no logo) and videos as same-origin downloads", async () => {
    readRestoredPublicDetail.mockResolvedValueOnce({
      ...base,
      media: [
        image("gallery", 1, 2),
        image("logo", 0, 9),
        image("cover", 0, 1),
        {
          purpose: "video",
          position: 0,
          object_key: `${key(3)}.hd.mp4`,
          kind: "video",
          has_light: true,
          width: null,
          height: null,
          focal_x: null,
          focal_y: null,
        },
      ],
    });
    const kit = await readSocialShareKit(api, ID);
    expect(readRestoredPublicDetail).toHaveBeenCalledWith(api, ID, {
      withContactChannels: false,
      withEngagement: false,
    });
    expect(kit).toEqual({
      title: "Ridges Village - cabin stay",
      city: "Richards Bay",
      price: "R850",
      photos: [
        {
          kind: "photo",
          position: 1,
          href: `/api/media/serve/${key(1)}`,
          objectKey: `${key(1)}`,
          downloadHref: `/api/admin/social-sharing/download?post=${ID}&file=${key(1)}`,
          downloadName: "ridges-village-cabin-stay-photo-1",
          width: 1080,
          height: 1350,
        },
        {
          kind: "photo",
          position: 2,
          href: `/api/media/serve/${key(2)}`,
          objectKey: `${key(2)}`,
          downloadHref: `/api/admin/social-sharing/download?post=${ID}&file=${key(2)}`,
          downloadName: "ridges-village-cabin-stay-photo-2",
          width: 1080,
          height: 1350,
        },
      ],
      videos: [
        {
          kind: "video",
          position: 1,
          href: `/api/media/serve/${key(3)}.hd.mp4`,
          objectKey: `${key(3)}.hd.mp4`,
          downloadHref: `/api/admin/social-sharing/download?post=${ID}&file=${key(3)}.hd.mp4`,
          downloadName: "ridges-village-cabin-stay-video-1",
          width: null,
          height: null,
        },
      ],
    });
    // Never the seller or anything to contact them by.
    expect(JSON.stringify(kit)).not.toMatch(/Thando|seller|phone|contact/i);
  });

  it.each([
    ["a free listing", { price_mode: "free", price_cents: "0" }, "Free"],
    ["a listing on request", { price_mode: "on_request", price_cents: null }, null],
    [
      "a tourism business's From price with its unit",
      {
        kind: "business",
        area: "tourism_events",
        price_mode: null,
        price_cents: null,
        condition: null,
        frontend: { data: { category_details: { price_from_cents: 85000, price_unit: "night" } } },
      },
      "From R850 per night",
    ],
    [
      "a business without a price",
      { kind: "business", area: "business", price_mode: null, price_cents: null, condition: null },
      null,
    ],
    [
      "an event's ticket price",
      {
        kind: "event",
        area: "tourism_events",
        price_mode: null,
        price_cents: null,
        frontend: { data: { ticket_price_cents: 15000 } },
      },
      "R150",
    ],
    [
      "a free event",
      {
        kind: "event",
        area: "tourism_events",
        price_mode: null,
        price_cents: null,
        frontend: { data: { ticket_price_cents: 0 } },
      },
      "Free",
    ],
  ])("words the price of %s as its page does", async (_name, change, price) => {
    readRestoredPublicDetail.mockResolvedValueOnce({ ...base, media: [], ...change });
    expect((await readSocialShareKit(api, ID))?.price).toBe(price);
  });

  it("is null once the post is no longer public", async () => {
    readRestoredPublicDetail.mockResolvedValueOnce(null);
    expect(await readSocialShareKit(api, ID)).toBeNull();
  });
});
