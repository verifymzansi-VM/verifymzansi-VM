import "server-only";
import { cache } from "react";
import { z } from "zod";
import { foundationServerPublicApi } from "./server-public";
import {
  readPublicEngagement,
  readRestoredCollection,
  readRestoredPublicDetail,
  restoredPublicRow,
  type PublicCollection,
} from "./marketplace-read";
import type { PostEngagement } from "./post-engagement";
import { readFoundationStorefront } from "./storefront";
import { searchFoundationPresentedCards } from "./public-cards";
import {
  stockCount,
  storefrontCard,
  storefrontTrade,
  type StorefrontSummary,
} from "../presentation/storefront";
import type { FoundationPublicPostCore } from "./public-post-contract";
import { readPublicBusinessSeen, readPublicBusinessStickers } from "./business-seen";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import type {
  LinkedBusinessRecord,
  PromotionDetailRecord,
} from "@/components/listings/promotion-detail-content";
import { createLogger } from "../utils/logger";
import { isPlaywrightTestMode } from "../supabase/playwright-mode";
import { readFoundationProgrammeShowcases } from "./organisation-sponsorships";
import {
  readFoundationOrganisationDirectory,
  readFoundationPublicOrganisation,
} from "./organisations";
const log = createLogger("HomePublicPosts");

/** Public identities only; deduplicate the home strip/section within a render
 * and bound concurrent detail reads while retaining the approved directory order. */
export const restoredOrganisationDirectory = cache(async () => {
  const api = foundationServerPublicApi();
  const entries = await readFoundationOrganisationDirectory(api);
  // One read: the directory carries each organisation's id and programmes.
  if (entries.every((entry) => entry.id && entry.programmes))
    return entries.map((entry) => ({ ...entry, id: entry.id!, programmes: entry.programmes! }));
  const rows = [];
  for (let offset = 0; offset < entries.length; offset += 8) {
    const batch = await Promise.all(
      entries.slice(offset, offset + 8).map(async (entry) => {
        const detail = await readFoundationPublicOrganisation(api, { slug: entry.slug });
        return detail ? { ...entry, ...detail } : null;
      })
    );
    rows.push(...batch.filter((row) => row !== null));
  }
  return rows;
});

export async function restoredProgrammeShowcases(
  placement: "home" | "business" | "tourism" | "market"
) {
  try {
    return await readFoundationProgrammeShowcases(foundationServerPublicApi(), { placement });
  } catch (error) {
    log.warn("Programme showcase unavailable", {
      placement,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return [];
  }
}

type HomeRows = Awaited<ReturnType<typeof readRestoredCollection>>["rows"];

/** The home rows draw from an area's newest 48 live posts: one database read. */
const HOME_POOL_SIZE = 48;
/** Each server copy remembers an area's posts for a minute, as the showroom does. */
const HOME_POOL_MS = 60_000;
const homePools = new Map<string, { at: number; rows: HomeRows }>();

/** `count` of the rows in a random order: every row is equally likely to be
 * picked and to stand in any place (a partial Fisher-Yates shuffle). */
function equalTurns(rows: HomeRows, count: number): HomeRows {
  const pool = [...rows];
  const picked = Math.min(count, pool.length);
  for (let i = 0; i < picked; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, picked);
}

/** One home page row: each visit gives the area's live posts equal turns, so an
 * older post is seen as often as a new one. The browser test copy keeps the
 * newest first, because its pictures must be stable. */
export async function restoredHomeCollection(
  collection: PublicCollection,
  tourism = false,
  limit = 8
) {
  const stable = isPlaywrightTestMode();
  const key = `${collection}|${tourism}`;
  const kept = homePools.get(key);
  if (kept && !stable && Date.now() - kept.at < HOME_POOL_MS)
    return { data: equalTurns(kept.rows, limit), error: null };
  const params = new URLSearchParams({ limit: String(stable ? limit : HOME_POOL_SIZE) });
  if (tourism) params.set("category", "tourism_hospitality");
  try {
    const { rows } = await readRestoredCollection(foundationServerPublicApi(), collection, params, {
      withStickers: false,
      withEngagement: false,
    });
    if (stable) return { data: rows, error: null };
    homePools.set(key, { at: Date.now(), rows });
    return { data: equalTurns(rows, limit), error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Posts unavailable";
    log.warn("Home preview unavailable", { collection, error: message });
    return { data: null, error: { message } };
  }
}

/** View and like totals of publicly listed posts, for the owner's post lists. */
export async function restoredPostEngagement(ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, PostEngagement>();
  return readPublicEngagement(foundationServerPublicApi(), ids);
}

type PublicDetail = NonNullable<Awaited<ReturnType<typeof readRestoredPublicDetail>>>;

/** Each server copy remembers a live post's public detail for 30 s, so a
 * shared post's page costs the database one read per copy every 30 s instead
 * of one per view (listing sites keep public pages 30-60 s; the showroom keeps
 * its order 60 s). Public reads only: no visitor's session or cookie is part
 * of the read, so every visitor may be given the same answer. Only found posts
 * are kept and failed reads never are: a new post shows at once, and a removed,
 * suspended or expired one leaves its page within 30 s. Each visit gets its own
 * copy. The browser test copy reads afresh (its tests remove and reopen posts). */
const DETAIL_MS = 30_000;
const DETAIL_ENTRIES = 500;
const details = new Map<string, { at: number; post: PublicDetail }>();

async function rememberedPublicDetail(id: string, withEngagement: boolean) {
  const read = () => readRestoredPublicDetail(foundationServerPublicApi(), id, { withEngagement });
  if (isPlaywrightTestMode()) return read();
  const key = `${withEngagement ? "totals" : "plain"}|${id}`;
  const kept = details.get(key);
  if (kept && Date.now() - kept.at < DETAIL_MS) return structuredClone(kept.post);
  const post = await read();
  details.delete(key);
  if (post) {
    details.set(key, { at: Date.now(), post: structuredClone(post) });
    if (details.size > DETAIL_ENTRIES) details.delete(details.keys().next().value!);
  }
  return post;
}

/** Forgets every remembered post detail and home row (unit tests only). */
export function resetPublicDetailMemoryForTests() {
  details.clear();
  homePools.clear();
}

/** A publicly live post without its view and like totals (the feed reads
 * those for all its slides at once). */
export const restoredPublicDetailWithoutTotals = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) return null;
  return rememberedPublicDetail(id, false);
});

/** A publicly live post as its page shows it, with its totals. */
export const restoredPublicDetail = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) return null;
  return rememberedPublicDetail(id, true);
});

/**
 * The link-preview card (`/api/share-preview`): title, place, price and cover
 * of a publicly live post of the requested kind, null otherwise (unknown,
 * unpublished, expired or another kind). No seller, contact, description or
 * evidence field leaves here.
 */
export async function restoredSharePreview(kind: FoundationPublicPostCore["kind"], id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const post = await readRestoredPublicDetail(foundationServerPublicApi(), id, {
    kind,
    withContactChannels: false,
    withEngagement: false,
  });
  if (!post) return null;
  const row = restoredPublicRow(post, post);
  return {
    title: row.title,
    tourism: post.area === "tourism_events",
    location_city: row.location_city,
    location_province: row.location_province,
    price_cents: row.price_cents,
    video_thumbnail: row.video_thumbnail,
    has_video: row.videos.length > 0,
  };
}

export const restoredListingDetail = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) return null;
  const [post, viewed] = await Promise.all([
    restoredPublicDetail(id),
    readPublicBusinessSeen(foundationServerPublicApi(), [id]).catch(() => new Map<string, never>()),
  ]);
  if (post?.kind !== "listing") return null;
  return { ...restoredPublicRow(post, post), ...viewed.get(id) };
});

export const restoredBusinessDetail = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) return null;
  const [post, stickerResult] = await Promise.all([
    restoredPublicDetail(id),
    readPublicBusinessStickers(foundationServerPublicApi(), [id]).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error })
    ),
  ]);
  if (post?.kind !== "business") return null;
  if (!stickerResult.ok) throw stickerResult.error;
  const sticker = stickerResult.value.get(id);
  const business: BusinessDetailRecord = {
    ...restoredPublicRow(post, post),
    ...sticker,
    owner_id: "",
  };
  return {
    business,
    ownerProfile: {
      display_name: post.seller.public_name,
      account_verification_status: post.seller.identity_verified ? "verified" : null,
    },
    promotions: [],
    isOwnerPreview: false,
  };
});

/**
 * The storefront a public business or listing belongs to (item 17b), or null
 * when the read fails, so the page renders as without a storefront.
 */
export const restoredStorefront = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) return null;
  try {
    return await readFoundationStorefront(foundationServerPublicApi(), id);
  } catch (error) {
    log.warn("Storefront unavailable", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return null;
  }
});

/**
 * The checked business a public listing's storefront belongs to, for the
 * listing's seller block: its name, "See all 18 cars" and its CIPC check
 * date. Null without a storefront.
 */
export async function restoredStorefrontSeller(id: string) {
  const storefront = await restoredStorefront(id);
  if (!storefront) return null;
  const api = foundationServerPublicApi();
  const [stickers, card] = await Promise.all([
    readPublicBusinessStickers(api, [storefront.businessId]).catch(() => new Map<string, object>()),
    // The business's logo, from its public card (owner decision 6: name and logo).
    searchFoundationPresentedCards(api, { post_id: storefront.businessId, limit: 1 })
      .then((page) => page.items[0] ?? null)
      .catch(() => null),
  ]);
  const sticker = stickers.get(storefront.businessId) as Record<string, unknown> | undefined;
  return {
    id: storefront.businessId,
    name: storefront.businessName,
    logoUrl: card ? (restoredPublicRow(card, undefined, card.presentation).logo_url ?? null) : null,
    seeAllLabel: `See all ${stockCount(storefront.categories, storefront.listings)}`,
    cipcCheckedAt: stickerText(sticker?.cipc_verified_at),
  };
}

/** The first page of a storefront's cards, newest first; null when it fails. */
export async function restoredStorefrontFirstPage(storefront: StorefrontSummary, pageSize: number) {
  const trade = storefrontTrade(storefront.categories);
  try {
    const { rows, total } = await readRestoredCollection(
      foundationServerPublicApi(),
      "listings",
      new URLSearchParams({
        storefront: storefront.businessId,
        sort: "newest",
        limit: String(pageSize),
      }),
      { withEngagement: false }
    );
    return { cards: rows.map((row) => storefrontCard(trade, row)), total };
  } catch (error) {
    log.warn("Storefront stock unavailable", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return null;
  }
}

export const restoredEventDetail = cache(async (id: string) => {
  const post = await restoredPublicDetail(id);
  if (post?.kind !== "event") return null;
  const promotion: PromotionDetailRecord = {
    ...restoredPublicRow(post, post),
    owner_id: "",
    category_key: null,
  };
  return promotion;
});

const stickerText = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * The business an event names as its host (saved with the event; the database
 * accepted only the poster's own business post), for the event page's host
 * card. Public reads only: null unless that business is publicly live, and null
 * when a read fails, so the event page still renders without the card. Only the
 * card's fields leave here; the owner id stays hidden (null), so the card never
 * claims the advertiser's verified position. The expiry dates let the page's
 * toPublicVerification recheck the CIPC and Seen stickers.
 */
export async function restoredEventHostBusiness(
  id: unknown
): Promise<
  (LinkedBusinessRecord & { cipc_expires_at: string | null; seen_expires_at: string | null }) | null
> {
  if (typeof id !== "string" || !z.uuid().safeParse(id).success) return null;
  try {
    const [post, stickers] = await Promise.all([
      restoredPublicDetail(id),
      readPublicBusinessStickers(foundationServerPublicApi(), [id], {
        withExpiry: true,
      }),
    ]);
    if (post?.kind !== "business") return null;
    const row = restoredPublicRow(post, post);
    const sticker = (stickers.get(post.id) ?? {}) as Record<string, unknown>;
    return {
      id: post.id,
      owner_id: null,
      business_name: row.business_name,
      logo_url: row.logo_url ?? null,
      cipc_verified_at: stickerText(sticker.cipc_verified_at),
      cipc_expires_at: stickerText(sticker.cipc_expires_at),
      seen_verified_at: stickerText(sticker.seen_verified_at),
      seen_expires_at: stickerText(sticker.seen_expires_at),
      seen_method: stickerText(sticker.seen_method),
      seen_city: stickerText(sticker.seen_city),
      owner_verified_role: stickerText(sticker.owner_verified_role),
      owner_position_title: stickerText(sticker.owner_position_title),
    };
  } catch {
    log.warn("Event host business unavailable");
    return null;
  }
}
