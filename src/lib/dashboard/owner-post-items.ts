import { OWNER_DEACTIVATED_REASON } from "@/lib/posting/content-status";
import { FREE_POST_CONFIG } from "@/lib/constants/pricing";
import type { MarketplaceArea } from "@/types/enums";
import type { HeldVideoState } from "@/lib/media/video-copies";

/**
 * The owner's posts in every section (Market, Business, Tourism & Events), as
 * My posts and the dashboard overview both show them. Both pages build and
 * group the posts here, so their counts always agree.
 */
export type DashboardItem = {
  revision?: number;
  id: string;
  status: string;
  title: string;
  price_cents?: number | null;
  category?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  published_at?: string | null;
  area: MarketplaceArea;
  /** Which kind of post the item is: used for edit and view addresses. */
  source: "listing" | "business" | "promotion";
  view_count?: number | null;
  photos?: string[];
  expires_at?: string | null;
  /** When the post is deleted: 3 days after it ends, or an event's end. */
  deletes_at?: string | null;
  status_reason?: string | null;
  promotion_type?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  /** Visibility funded by an organisation (derived from the slot). */
  sponsored?: boolean;
  /** A video the server still converts, or could not convert. */
  video_status?: HeldVideoState;
};

export type BusinessDashboardRow = {
  revision?: number;
  id: string;
  business_name?: string | null;
  status: string;
  category?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  area?: string | null;
  cover_photo?: string | null;
  logo_url?: string | null;
  gallery_photos?: string[] | null;
  expires_at?: string | null;
  deletes_at?: string | null;
  status_reason?: string | null;
  view_count?: number | null;
  video_status?: HeldVideoState;
};

function asArray<T>(input: unknown): T[] {
  return Array.isArray(input) ? (input as T[]) : [];
}

/** The owner's three post lists (Market listings, businesses, events) as one list. */
export function buildDashboardItems(
  listings: unknown,
  businesses: unknown,
  events: unknown
): DashboardItem[] {
  return [
    ...asArray<DashboardItem>(listings).map((listing) => ({
      ...listing,
      source: "listing" as const,
      expires_at: listing.expires_at ?? null,
      view_count: listing.view_count ?? null,
    })),
    ...asArray<BusinessDashboardRow>(businesses).map((business): DashboardItem => ({
      id: business.id,
      revision: business.revision,
      title: business.business_name || "Untitled business",
      status: business.status,
      category: business.category,
      created_at: business.created_at,
      updated_at: business.updated_at ?? null,
      area: business.area === "PROMOTIONS_EVENTS" ? "PROMOTIONS_EVENTS" : "MZANSI_BUSINESS",
      source: "business",
      photos: [
        business.cover_photo,
        business.logo_url,
        ...(Array.isArray(business.gallery_photos) ? business.gallery_photos : []),
      ].filter(Boolean) as string[],
      status_reason: business.status_reason,
      video_status: business.video_status,
      expires_at: business.expires_at ?? null,
      deletes_at: business.deletes_at ?? null,
      price_cents: null,
      view_count: business.view_count ?? null,
    })),
    ...asArray<DashboardItem & Record<string, unknown>>(events).map((promotion) => ({
      ...promotion,
      area: "PROMOTIONS_EVENTS" as const,
      source: "promotion" as const,
      photos: Array.isArray(promotion.photos) ? promotion.photos : [],
      expires_at:
        (promotion.expires_at as string | null | undefined) ??
        (promotion.end_date as string | null | undefined) ??
        null,
      promotion_type: (promotion.promotion_type as string | null | undefined) ?? null,
      start_date: (promotion.start_date as string | null | undefined) ?? null,
      end_date: (promotion.end_date as string | null | undefined) ?? null,
    })),
  ];
}

export function sortByNewest<T extends { created_at?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bTime - aTime;
  });
}

function addDaysIso(value: string | null | undefined, days: number) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;
  return new Date(timestamp + days * 24 * 60 * 60 * 1000).toISOString();
}

function isLiveStatus(status: string) {
  return status === "active" || status === "live";
}

export function getPostExpiresAt(item: DashboardItem) {
  if (item.expires_at) return item.expires_at;
  if (item.source === "promotion") {
    return addDaysIso(item.published_at ?? item.created_at, FREE_POST_CONFIG.durationDays);
  }
  return addDaysIso(item.created_at, FREE_POST_CONFIG.durationDays);
}

function isExpiredByVisibilityWindow(item: DashboardItem, now: Date) {
  if (!isLiveStatus(item.status)) return false;
  const expiresAt = getPostExpiresAt(item);
  if (!expiresAt) return false;
  const expiryTime = new Date(expiresAt).getTime();
  return Number.isFinite(expiryTime) && expiryTime <= now.getTime();
}

/** A live post whose visibility window has passed shows as expired. */
export function applyDashboardExpiryStatus(item: DashboardItem, now = new Date()): DashboardItem {
  return isExpiredByVisibilityWindow(item, now)
    ? {
        ...item,
        status: "expired",
        status_reason: item.status_reason ?? "Post visibility period expired",
      }
    : item;
}

function isPendingStatus(status: string) {
  return status === "pending_review" || status === "pending_moderation";
}

function isEndedItem(item: Pick<DashboardItem, "status" | "status_reason">) {
  return (
    item.status === "expired" ||
    item.status === "sold" ||
    (item.status === "hidden" && item.status_reason === OWNER_DEACTIVATED_REASON)
  );
}

/** The My posts tabs. Every item lands in at most one group. */
export function groupDashboardItems<T extends DashboardItem>(items: T[]) {
  return {
    active: items.filter((item) => isLiveStatus(item.status)),
    pending: items.filter((item) => isPendingStatus(item.status)),
    expired: items.filter(isEndedItem),
    rejected: items.filter((item) => item.status === "rejected"),
    // Drafts: unfinished copies and spreadsheet drafts.
    drafts: items.filter((item) => item.status === "draft"),
  };
}

function sameTitle(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-ZA");
}

function timeOf(item: DashboardItem) {
  const time = new Date(item.created_at ?? 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * Rejected posts the owner has since replaced: a newer post in the same
 * section with the same title that is not rejected (live, in review, ended
 * or a draft). Only marked on My posts; nothing is deleted.
 */
export function replacedRejectedIds(items: DashboardItem[]): Set<string> {
  const replaced = new Set<string>();
  for (const rejected of items) {
    if (rejected.status !== "rejected") continue;
    const title = sameTitle(rejected.title);
    if (!title) continue;
    const newer = items.some(
      (other) =>
        other.id !== rejected.id &&
        other.status !== "rejected" &&
        other.area === rejected.area &&
        sameTitle(other.title) === title &&
        timeOf(other) >= timeOf(rejected)
    );
    if (newer) replaced.add(rejected.id);
  }
  return replaced;
}

/** Live events whose end is the date the post is removed. */
export function isLiveEvent(item: DashboardItem) {
  return (
    item.source === "promotion" && item.promotion_type === "event" && isLiveStatus(item.status)
  );
}

/** Live posts (not events) that stop showing within `days`. */
export function countExpiringSoon(items: DashboardItem[], days: number, now = new Date()) {
  const limit = now.getTime() + days * 24 * 60 * 60 * 1000;
  return items.filter((item) => {
    if (!isLiveStatus(item.status) || isLiveEvent(item)) return false;
    const expiresAt = getPostExpiresAt(item);
    if (!expiresAt) return false;
    const time = new Date(expiresAt).getTime();
    return Number.isFinite(time) && time > now.getTime() && time < limit;
  }).length;
}

/** Bulk actions on My posts (the same names as api.run_my_post_bulk_action). */
type BulkAction = "pause" | "reactivate" | "mark_sold" | "send_for_review";

/**
 * The bulk actions that apply to one post in its current state, so the bulk
 * bar offers only those: pause a live post, mark a live Market item sold,
 * reactivate an ended post (not a free event), send a draft or a rejected post
 * for review (not one already replaced by a corrected copy). Delete applies to
 * every post and is not listed.
 */
export function bulkActionsForItem(
  item: Pick<DashboardItem, "status" | "status_reason" | "source" | "promotion_type">,
  replaced = false
): BulkAction[] {
  const isFreeEvent = item.source === "promotion" && item.promotion_type === "event";
  if (isLiveStatus(item.status)) {
    return item.source === "listing" ? ["pause", "mark_sold"] : ["pause"];
  }
  if (isEndedItem(item)) return isFreeEvent ? [] : ["reactivate"];
  if (item.status === "draft") return ["send_for_review"];
  if (item.status === "rejected") return replaced ? [] : ["send_for_review"];
  return [];
}
