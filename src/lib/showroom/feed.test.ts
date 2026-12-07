import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as PublicCards from "@/lib/foundation/public-cards";
import type * as PublicMediaUrl from "@/lib/foundation/public-media-url";

const {
  searchFoundationCards,
  searchFoundationPresentedCards,
  loadFoundationPresentedShowroom,
  loadFoundationShowroom,
  resolveIpGeolocation,
  warn,
} = vi.hoisted(() => ({
  searchFoundationCards: vi.fn(),
  searchFoundationPresentedCards: vi.fn(),
  loadFoundationPresentedShowroom: vi.fn(),
  loadFoundationShowroom: vi.fn(),
  resolveIpGeolocation: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-public", () => ({ foundationServerPublicApi: () => ({}) }));
vi.mock("@/lib/foundation/public-cards", async () => ({
  searchFoundationCards,
  searchFoundationPresentedCards,
  loadFoundationPresentedShowroom,
  loadFoundationShowroom,
  // The real media key rule, so a key it refuses never reaches a card.
  foundationMediaUrl: (
    await vi.importActual<typeof PublicMediaUrl>("@/lib/foundation/public-media-url")
  ).foundationMediaUrl,
  FoundationPostsUnavailableError: (
    await vi.importActual<typeof PublicCards>("@/lib/foundation/public-cards")
  ).FoundationPostsUnavailableError,
}));
vi.mock("@/lib/services/ip-geolocation", () => ({ resolveIpGeolocation }));
vi.mock("@/lib/utils/logger", () => ({ createLogger: () => ({ warn, error: vi.fn() }) }));

import { FoundationPostsUnavailableError } from "@/lib/foundation/public-cards";
import { loadShowroomItems, resetShowroomCachesForTests, showroomVisitorArea } from "./feed";

const ID = (n: number) => `${n}d5e6f70-8192-4a3b-9c4d-5e6f708192a3`;
const KEY = (n: number) => `media/${n}0000000-0000-4000-8000-000000000000`;
/** Every card's preview picture unless a test gives another. */
const IMG = KEY(0);
const MEDIA = "https://media.test";
const url = (key: string) => `${MEDIA}/${key}`;

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: "listing",
  area: "market",
  title: `Post ${id.slice(0, 4)}`,
  summary: "Barely used",
  locality: "Durban",
  price_cents: "125000",
  preview: { image_key: IMG, video_key: null },
  is_new: false,
  ...extra,
});
/** A presented card with owner pictures of the given purposes. */
const presented = (
  id: string,
  media: { purpose: "poster" | "logo"; key: string }[],
  extra: Record<string, unknown> = {}
) => ({
  ...card(id, extra),
  presentation: {
    business_type: null,
    event_window: null,
    frontend: {
      data: {},
      media: media.map(({ purpose, key }) => ({
        purpose,
        position: 0,
        object_key: key,
        width: 720,
        height: 1280,
      })),
    },
  },
});
const first = () => 0;
/** A province no other test uses, so no remembered order carries over. */
const onlyIn = (province: string) => ({ country: "ZA", regionCode: "XX", province, city: null });
let surfaceCall = 0;
/** A different area per test, so the minute's remembered order never carries over. */
const area = () => ({
  country: "ZA",
  regionCode: "KZN",
  province: "KwaZulu-Natal",
  city: ["Durban", "Pietermaritzburg", "Richards Bay", "Newcastle", "Ballito"][surfaceCall++ % 5],
});

describe("showroomVisitorArea", () => {
  beforeEach(() => vi.clearAllMocks());

  it("gives the foundation province and city of a listed city", () => {
    resolveIpGeolocation.mockReturnValue({
      country: "ZA",
      regionCode: "KZN",
      province: "KwaZulu-Natal",
      city: "Durban",
    });
    expect(showroomVisitorArea()).toEqual({ province: "kzn", city: "kzn_durban" });
  });

  it("gives the province alone for a city the site does not list", () => {
    resolveIpGeolocation.mockReturnValue({
      country: "ZA",
      regionCode: "GP",
      province: "Gauteng",
      city: "Nowhere-on-the-list",
    });
    expect(showroomVisitorArea()).toEqual({ province: "gp" });
  });

  it("gives nothing outside South Africa, without data, or when reading fails", () => {
    resolveIpGeolocation.mockReturnValue({
      country: "GB",
      regionCode: "ENG",
      province: null,
      city: "London",
    });
    expect(showroomVisitorArea()).toEqual({});
    resolveIpGeolocation.mockReturnValue(null);
    expect(showroomVisitorArea()).toEqual({});
    resolveIpGeolocation.mockImplementation(() => {
      throw new Error("No request context");
    });
    expect(showroomVisitorArea()).toEqual({});
  });
});

describe("loadShowroomItems", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetShowroomCachesForTests();
    vi.stubEnv("NEXT_PUBLIC_MEDIA_URL", MEDIA);
    resolveIpGeolocation.mockImplementation(area);
    searchFoundationPresentedCards.mockResolvedValue({ items: [] });
    searchFoundationCards.mockResolvedValue({ items: [] });
    loadFoundationShowroom.mockResolvedValue([]);
  });

  it("asks for the fair order and presentations in one RPC and tags new posts", async () => {
    resolveIpGeolocation.mockReturnValue({
      country: "ZA",
      regionCode: "WC",
      province: "Western Cape",
      city: "Cape Town",
    });
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(ID(1), [], { is_new: true }),
      presented(ID(2), []),
    ]);
    const items = await loadShowroomItems("market", first);
    expect(loadFoundationPresentedShowroom).toHaveBeenCalledWith(
      {},
      { showroom: "market", province: "wc", city: "wc_cape_town" }
    );
    expect(items).toEqual([
      {
        id: ID(1),
        type: "listing",
        href: `/listing/${ID(1)}`,
        title: "Post 1d5e",
        description: "Barely used",
        location: "Durban",
        mediaUrl: url(IMG),
        mediaKind: "image",
        posterUrl: url(IMG),
        price: 1250,
        statusLabel: "New",
        statusClassName: expect.stringContaining("bg-brand-gold"),
      },
      expect.objectContaining({ id: ID(2) }),
    ]);
    expect(items[1]).not.toHaveProperty("statusLabel");
    expect(items[0]).not.toHaveProperty("logoUrl");
    // Presentations arrive in the single showroom_feed RPC: no N+1 follow-up calls.
    expect(searchFoundationPresentedCards).not.toHaveBeenCalled();
    expect(loadFoundationShowroom).not.toHaveBeenCalled();
  });

  it("asks the all-South-Africa queue when the area is unknown", async () => {
    resolveIpGeolocation.mockReturnValue(null);
    loadFoundationPresentedShowroom.mockResolvedValue([]);
    await expect(loadShowroomItems("tourism", first)).resolves.toEqual([]);
    expect(loadFoundationPresentedShowroom).toHaveBeenCalledWith({}, { showroom: "tourism" });
  });

  it("puts one of the first three at the front and keeps the rest in order", async () => {
    loadFoundationPresentedShowroom.mockResolvedValue(
      [1, 2, 3, 4].map((n) => presented(ID(n), []))
    );
    const order = (items: { id: string }[]) => items.map((item) => item.id);
    expect(order(await loadShowroomItems("home", () => 0.99))).toEqual([
      ID(3),
      ID(1),
      ID(2),
      ID(4),
    ]);
  });

  it("remembers a failed fair read for a minute: one database read per visit", async () => {
    vi.useFakeTimers();
    try {
      resolveIpGeolocation.mockReturnValue({
        country: "ZA",
        regionCode: "GP",
        province: "Gauteng",
        city: "Sandton",
      });
      loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
      searchFoundationPresentedCards.mockResolvedValue({ items: [card(ID(6))] });
      await loadShowroomItems("market", first);
      await loadShowroomItems("market", first);
      expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(1);
      expect(loadFoundationShowroom).not.toHaveBeenCalled();
      expect(searchFoundationPresentedCards).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(60_000);
      loadFoundationPresentedShowroom.mockResolvedValue([presented(ID(7), [])]);
      const items = await loadShowroomItems("market", first);
      expect(items.map((item) => item.id)).toEqual([ID(7)]);
      expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(2);
      expect(searchFoundationPresentedCards).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the front card on the browser test copy, whose pictures must be stable", async () => {
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", "1");
    try {
      loadFoundationPresentedShowroom.mockResolvedValue([1, 2, 3].map((n) => presented(ID(n), [])));
      const items = await loadShowroomItems("tourism", () => 0.99);
      expect(items.map((item) => item.id)).toEqual([ID(1), ID(2), ID(3)]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // LIM-APP-showroom-cache: a minute per showroom and area.
  it("remembers the order for a minute per showroom and area", async () => {
    vi.useFakeTimers();
    try {
      resolveIpGeolocation.mockReturnValue({
        country: "ZA",
        regionCode: "GP",
        province: "Gauteng",
        city: "Pretoria",
      });
      loadFoundationPresentedShowroom.mockResolvedValue([presented(ID(1), [])]);
      await loadShowroomItems("business", first);
      await loadShowroomItems("business", first);
      expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(1);
      await loadShowroomItems("home", first);
      expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(60_000);
      await loadShowroomItems("business", first);
      expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(3);
      expect(searchFoundationPresentedCards).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the plain fair showroom when presented showroom cards are refused", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Eastern Cape"));
    loadFoundationPresentedShowroom.mockRejectedValue(new Error("Invalid presentation"));
    loadFoundationShowroom.mockResolvedValue([card(ID(1)), card(ID(2))]);
    const items = await loadShowroomItems("business", first);
    expect(items.map((item) => item.id)).toEqual([ID(1), ID(2)]);
    expect(loadFoundationShowroom).toHaveBeenCalledWith(
      {},
      { showroom: "business", province: "ec" }
    );
    expect(searchFoundationPresentedCards).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("refused their presentations"),
      expect.objectContaining({ surface: "business" })
    );
  });

  it("falls back to the newest posts when the fair order fails", async () => {
    loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
    searchFoundationPresentedCards.mockResolvedValue({ items: [card(ID(5))] });
    const items = await loadShowroomItems("tourism", first);
    expect(items.map((item) => item.id)).toEqual([ID(5)]);
    expect(searchFoundationPresentedCards).toHaveBeenCalledWith(
      {},
      { limit: 7, area: "tourism_events" }
    );
  });

  it("keeps a failed showroom from crashing the page", async () => {
    loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
    searchFoundationPresentedCards.mockRejectedValue(new Error("Synthetic timeout"));
    await expect(loadShowroomItems("home", first)).resolves.toEqual([]);
    expect(searchFoundationPresentedCards).toHaveBeenCalledWith({}, { limit: 15 });
  });

  it("shows a video-only post's chosen frame as its poster", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Free State"));
    const videoOnly = { image_key: null, video_key: KEY(1) };
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(ID(1), [{ purpose: "poster", key: KEY(2) }], { preview: videoOnly }),
    ]);
    const [item] = await loadShowroomItems("tourism", first);
    expect(item).toMatchObject({
      mediaUrl: url(KEY(1)),
      mediaKind: "video",
      posterUrl: url(KEY(2)),
    });
    expect(item).not.toHaveProperty("logoUrl");
  });

  it("adds the post's logo and keeps its preview picture as the poster", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Limpopo"));
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(ID(1), [
        { purpose: "logo", key: KEY(3) },
        { purpose: "poster", key: KEY(4) },
      ]),
    ]);
    const [item] = await loadShowroomItems("business", first);
    expect(item).toMatchObject({ posterUrl: url(IMG), logoUrl: url(KEY(3)) });
  });

  it("gives the newest posts their chosen frame and logo too", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Mpumalanga"));
    loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
    searchFoundationPresentedCards.mockResolvedValue({
      items: [
        presented(
          ID(8),
          [
            { purpose: "poster", key: KEY(5) },
            { purpose: "logo", key: KEY(6) },
          ],
          { preview: { image_key: null, video_key: KEY(7) } }
        ),
      ],
    });
    const [item] = await loadShowroomItems("market", first);
    expect(item).toMatchObject({ posterUrl: url(KEY(5)), logoUrl: url(KEY(6)) });
  });

  it("leaves a post with neither poster nor logo showing its preview picture alone", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("North West"));
    const videoOnly = { image_key: null, video_key: KEY(1) };
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(ID(1), [], { preview: videoOnly }),
      presented(ID(2), [], { preview: videoOnly }),
      presented(ID(3), []),
    ]);
    const items = await loadShowroomItems("home", first);
    expect(items.map((item) => item.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(items.map((item) => item.posterUrl)).toEqual([undefined, undefined, url(IMG)]);
    for (const item of items) expect(item).not.toHaveProperty("logoUrl");
    expect(searchFoundationPresentedCards).not.toHaveBeenCalled();
  });

  it("gives simultaneous misses each their own order read", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Limpopo"));
    let release: (cards: unknown[]) => void = () => {};
    loadFoundationPresentedShowroom.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const visits = [loadShowroomItems("business", first), loadShowroomItems("business", first)];
    release([
      presented(ID(1), [{ purpose: "logo", key: KEY(5) }]),
      presented(ID(2), [{ purpose: "logo", key: KEY(5) }]),
    ]);
    const [one, two] = await Promise.all(visits);
    expect(one).toEqual(two);
    expect(one.map((item) => item.logoUrl)).toEqual([url(KEY(5)), url(KEY(5))]);
    // Nothing is shared between visits, so no visit can wait on another
    // request's read; the minute's cache keeps such misses rare.
    expect(loadFoundationPresentedShowroom).toHaveBeenCalledTimes(2);
    expect(searchFoundationPresentedCards).not.toHaveBeenCalled();
  });

  it("shows the chosen frame, not the first photo, for a post with a video and photos", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Northern Cape"));
    const mixed = { image_key: KEY(1), video_key: KEY(2) };
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(ID(1), [{ purpose: "poster", key: KEY(3) }], { preview: mixed }),
      presented(ID(2), [], { preview: mixed }),
    ]);
    const items = await loadShowroomItems("market", first);
    expect(items[0]).toMatchObject({
      mediaUrl: url(KEY(2)),
      mediaKind: "video",
      posterUrl: url(KEY(3)),
    });
    // With no chosen frame, the first photo stays the poster.
    expect(items[1]).toMatchObject({ mediaKind: "video", posterUrl: url(KEY(1)) });
  });

  it("drops a frame or logo whose key the media rule refuses", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Eastern Cape"));
    const mixed = { image_key: KEY(1), video_key: KEY(2) };
    loadFoundationPresentedShowroom.mockResolvedValue([
      presented(
        ID(1),
        [
          { purpose: "poster", key: "https://elsewhere.example/frame.jpg" },
          { purpose: "logo", key: "media/../logo" },
        ],
        { preview: mixed }
      ),
    ]);
    const [item] = await loadShowroomItems("business", first);
    expect(item!.posterUrl).toBe(url(KEY(1)));
    expect(item).not.toHaveProperty("logoUrl");
  });

  it("keeps the newest cards, without presentations, when their presented page is refused", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Gauteng"));
    loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
    searchFoundationPresentedCards.mockRejectedValue(new Error("Invalid public card presentation"));
    searchFoundationCards.mockResolvedValue({ items: [card(ID(1)), card(ID(2))] });
    const items = await loadShowroomItems("business", first);
    expect(items.map((item) => item.id)).toEqual([ID(1), ID(2)]);
    expect(items[0]).toMatchObject({ posterUrl: url(IMG) });
    expect(searchFoundationCards).toHaveBeenCalledWith({}, { limit: 7, area: "business" });
  });

  it("does not repeat a failed newest-posts database read", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("Western Cape"));
    loadFoundationPresentedShowroom.mockRejectedValue(new FoundationPostsUnavailableError());
    searchFoundationPresentedCards.mockRejectedValue(new FoundationPostsUnavailableError());
    await expect(loadShowroomItems("home", first)).resolves.toEqual([]);
    expect(searchFoundationCards).not.toHaveBeenCalled();
  });

  it("falls back to the newest posts if building the fair order throws", async () => {
    resolveIpGeolocation.mockReturnValue(onlyIn("KwaZulu-Natal"));
    // A malformed order that the card step cannot read.
    loadFoundationPresentedShowroom.mockResolvedValue([null]);
    searchFoundationPresentedCards.mockResolvedValue({ items: [card(ID(4))] });
    const items = await loadShowroomItems("tourism", first);
    expect(items.map((item) => item.id)).toEqual([ID(4)]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Fair showroom failed"),
      expect.objectContaining({ surface: "tourism" })
    );
  });
});
