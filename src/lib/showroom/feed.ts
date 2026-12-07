import "server-only";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import {
  FoundationPostsUnavailableError,
  searchFoundationCards,
  searchFoundationPresentedCards,
  foundationMediaUrl,
  loadFoundationPresentedShowroom,
  loadFoundationShowroom,
  type FoundationCardPresentation,
  type FoundationPresentedShowroomCard,
  type FoundationShowroomCard,
  type FoundationShowroomRequest,
} from "@/lib/foundation/public-cards";
import { foundationVideoUrl } from "@/lib/foundation/public-media-url";
import {
  resolveRestoredLocality,
  resolveRestoredProvince,
} from "@/lib/foundation/restored-locality";
import { normalizeProvinceName, resolveCityName } from "@/lib/constants/sa-provinces";
import { resolveIpGeolocation } from "@/lib/services/ip-geolocation";
import type { CarouselItem } from "@/components/showrooms/showroom-card-carousel";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("ShowroomFeed");

/** The showrooms on the home page and each area page. */
export type ShowroomSurface = "home" | "business" | "market" | "tourism";

const SHOWROOM_LIMITS: Record<ShowroomSurface, number> = {
  home: 15,
  business: 7,
  market: 7,
  tourism: 7,
};

/** Each server copy remembers a showroom order with its card presentations
 * (or that reading it failed) for a minute per showroom and area, so the
 * database sees at most one fair-order read per showroom and area a minute.
 * So a logo or chosen frame the owner removes can still show for up to about
 * 75 s (a minute's memory of an answer that can take up to the 15 s read
 * timeout to come); accepted for a showroom. */
const CACHE_MS = 60_000;
/** At most this many remembered orders (4 showrooms x areas); the oldest goes first. */
const CACHE_ENTRIES = 400;
type CachedShowroomCard =
  FoundationPresentedShowroomCard | (FoundationShowroomCard & { presentation?: undefined });
const orders = new Map<string, { at: number; cards: CachedShowroomCard[] | null }>();

/** "New" in the card's badge spot: gold with dark green text (brand accents). */
const NEW_TAG = "New";
const NEW_TAG_CLASS = "bg-brand-gold-300 text-brand-green-900 ring-brand-gold-500/40";

type Area = Pick<FoundationShowroomRequest, "province" | "city">;

/**
 * The visitor's rough area from this request's Cloudflare data, as foundation
 * province and city ids: a province and city, a province alone, or nothing
 * (outside South Africa, no data, or a place the site does not list). Read for
 * this page only; never stored.
 */
export function showroomVisitorArea(): Area {
  try {
    const geo = resolveIpGeolocation();
    if (geo?.country !== "ZA") return {};
    const provinceName = normalizeProvinceName(geo.province);
    if (!provinceName) return {};
    const cityName = resolveCityName(provinceName, geo.city);
    if (cityName) {
      try {
        const { p_province, p_city } = resolveRestoredLocality(provinceName, cityName);
        return { province: p_province, city: p_city };
      } catch {
        // A city the site does not list: the province alone.
      }
    }
    const province = resolveRestoredProvince(provinceName);
    return province ? { province } : {};
  } catch {
    return {};
  }
}

/** The owner's first picture of one purpose (a video's chosen frame or the
 * post's logo), as its media address, or undefined. */
function presentedMediaUrl(
  presentation: FoundationCardPresentation | undefined,
  purpose: "poster" | "logo"
) {
  const first = (presentation?.frontend?.media ?? [])
    .filter((media) => media.purpose === purpose)
    .sort((a, b) => a.position - b.position)[0];
  return foundationMediaUrl(first?.object_key) ?? undefined;
}

function carouselItem(
  post: {
    id: string;
    kind: "listing" | "business" | "event";
    area: string;
    title: string;
    summary: string;
    locality: string;
    price_cents: string | null;
    preview: { image_key: string | null; video_key: string | null; video_light?: boolean };
    is_new?: boolean;
  },
  presentation?: FoundationCardPresentation
): CarouselItem {
  const logoUrl = presentedMediaUrl(presentation, "logo");
  return {
    id: post.id,
    type: post.kind === "event" ? "promotion" : post.kind,
    href: `${post.kind === "listing" ? "/listing" : post.area === "business" ? "/mzansi-business" : "/tourism-events"}/${post.id}`,
    title: post.title,
    description: post.summary,
    location: post.locality,
    mediaUrl:
      foundationVideoUrl(post.preview.video_key, post.preview.video_light) ??
      foundationMediaUrl(post.preview.image_key) ??
      undefined,
    mediaKind: post.preview.video_key ? "video" : "image",
    // A video plays over the frame the owner chose; its preview picture (a
    // mixed post's first photo, none for a video-only post) is used only when
    // no chosen frame is known, as on the 27 October cards.
    posterUrl:
      (post.preview.video_key ? presentedMediaUrl(presentation, "poster") : undefined) ??
      foundationMediaUrl(post.preview.image_key) ??
      undefined,
    ...(logoUrl ? { logoUrl } : {}),
    price: post.price_cents === null ? null : Number(post.price_cents) / 100,
    ...(post.is_new ? { statusLabel: NEW_TAG, statusClassName: NEW_TAG_CLASS } : {}),
  };
}

/** Puts a value last in a bounded map, dropping the oldest past the limit. */
function remember<V>(map: Map<string, V>, key: string, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

/** The fair order's cards with their presentations for the showroom and area,
 * or null when they cannot be read; either is remembered for a minute. Each
 * visit that misses reads the order itself in one RPC, so its wait never
 * depends on another request. One card failing its presentation check refuses
 * the presented page, so the plain fair order (preview pictures alone) stands
 * in; a failed database read is not repeated. */
async function fairCards(
  surface: ShowroomSurface,
  area: Area,
  key: string
): Promise<CachedShowroomCard[] | null> {
  const now = Date.now();
  const kept = orders.get(key);
  if (kept && now - kept.at < CACHE_MS) return kept.cards;
  let cards: CachedShowroomCard[] | null = null;
  const request = { showroom: surface, ...area };
  try {
    const api = foundationServerPublicApi();
    try {
      cards = await loadFoundationPresentedShowroom(api, request);
    } catch (error) {
      if (error instanceof FoundationPostsUnavailableError) throw error;
      log.warn("Fair showroom cards refused their presentations; showing them without", {
        surface,
        error: error instanceof Error ? error.message : "Unknown error",
      });
      cards = await loadFoundationShowroom(api, request);
    }
  } catch (error) {
    log.warn("Fair showroom unavailable; showing the newest posts for a minute", {
      surface,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
  remember(orders, key, { at: now, cards }, CACHE_ENTRIES);
  return cards;
}

/** The fair order's cards with their presentations, or null when the order
 * cannot be read. */
async function fairOrder(surface: ShowroomSurface, area: Area): Promise<CarouselItem[] | null> {
  const key = `${surface}|${area.province ?? ""}|${area.city ?? ""}`;
  const cards = await fairCards(surface, area, key);
  if (!cards) return null;
  return cards.map((card) => carouselItem(card, card.presentation));
}

/** Forgets every remembered order (unit tests only). */
export function resetShowroomCachesForTests() {
  orders.clear();
}

/** The newest posts, as before the fair order (used only when it fails). One
 * card failing its presentation check refuses the whole presented page, so the
 * plain cards (preview pictures alone) stand in for that page. A failed
 * database read is not repeated. */
async function newestFirst(surface: ShowroomSurface): Promise<CarouselItem[]> {
  const api = foundationServerPublicApi();
  const input = {
    limit: SHOWROOM_LIMITS[surface],
    ...(surface === "home" ? {} : { area: surface === "tourism" ? "tourism_events" : surface }),
  };
  try {
    const page = await searchFoundationPresentedCards(api, input);
    return page.items.map((item) => carouselItem(item, item.presentation));
  } catch (error) {
    if (error instanceof FoundationPostsUnavailableError) throw error;
    log.warn("Newest showroom cards refused their presentations; showing them without", {
      surface,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    const page = await searchFoundationCards(api, input);
    return page.items.map((item) => carouselItem(item));
  }
}

/** A different one of the first three at the front on each visit; the rest keep their order. */
function rotateFront(items: CarouselItem[], random: () => number): CarouselItem[] {
  const front = Math.floor(random() * Math.min(3, items.length));
  if (front === 0) return items;
  return [items[front]!, ...items.filter((_, index) => index !== front)];
}

/**
 * Showroom cards for a page: the fair order for the visitor's area (turns,
 * the 3 / 2 / 2 area mix, the New tag), or the newest posts if that read
 * fails. Never throws: on any failure the showroom shows no cards.
 */
export async function loadShowroomItems(
  surface: ShowroomSurface,
  random: () => number = Math.random
): Promise<CarouselItem[]> {
  let fair: CarouselItem[] | null = null;
  try {
    fair = await fairOrder(surface, showroomVisitorArea());
  } catch (error) {
    log.warn("Fair showroom failed; showing the newest posts", {
      surface,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
  // Visual pictures must be stable: the browser test copy keeps the front card.
  if (fair) return rotateFront(fair, process.env.PLAYWRIGHT_TEST_MODE === "1" ? () => 0 : random);
  try {
    return await newestFirst(surface);
  } catch (error) {
    log.warn("Showroom feed unavailable", {
      surface,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return [];
  }
}
