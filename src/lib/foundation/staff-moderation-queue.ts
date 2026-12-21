import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { readHeldVideos, withHeldVideos } from "./held-videos";
import { parseRestoredOwnerPost, restoredOwnerPostRow } from "./restored-owner-posts";
import type { ModerationItem } from "@/components/admin/moderation/moderation-preview-panel";
import type { ClaimView } from "../services/queue-claims";
import { claimTypeOf } from "../admin/moderation-items";
import { getContentEditChanges } from "../content-edit-diff";
import { FoundationStaffReadError } from "./staff-read";
import { areaLabel, restoredArea, restoredContentType, type FoundationArea } from "./areas";
import { readStaffCopyFacts } from "./staff-copy-facts";
import { readStaffSellerFacts } from "./staff-seller-facts";
import { videoLimitSeconds } from "../media/video-length";
import { createLogger } from "../utils/logger";
const log = createLogger("StaffModerationQueue");
const instant = z.iso.datetime({ offset: true });
const generation = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((v) => BigInt(v) <= BigInt("9223372036854775807"));
const queue = z.strictObject({
  account_id: z.uuid(),
  total: z.number().int().nonnegative(),
  my_claims: z.number().int().min(0).max(20),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        kind: z.enum(["listing", "business", "event"]),
        area: z.enum(["market", "business", "tourism_events"]),
        category: z.string(),
        title: z.string().nullable(),
        created_at: instant,
        updated_at: instant,
        revision: z.number().int().positive(),
        edit_of: z.uuid().nullable(),
        owner_id: z.uuid().nullable(),
        // The poster's short public name, claimed rows only
        // (20261130230100_staff_tools_and_closure_credit.sql).
        owner_name: z.string().max(120).nullable(),
        claim: z
          .strictObject({
            mine: z.boolean(),
            holderName: z.string(),
            expiresAt: instant,
            generation: generation.nullable(),
            nonce: z.uuid().nullable(),
          })
          .refine((v) =>
            v.mine
              ? v.generation !== null && v.nonce !== null
              : v.generation === null && v.nonce === null
          )
          .nullable(),
        review: z.unknown(),
        live: z.unknown(),
      })
    )
    .max(220),
});
/** Unclaimed rows are queue summaries. Full review data and exact fences can
 * only come from the caller's currently held native claim. */
export function parseStaffModerationQueue(input: unknown, accountId: string) {
  const facts = queue.parse(input);
  if (
    facts.account_id !== accountId ||
    new Set(facts.items.map((r) => r.id)).size !== facts.items.length
  )
    throw new FoundationStaffReadError(503);
  const claims: Record<string, ClaimView> = {};
  const allItems: ModerationItem[] = facts.items.map((row) => {
    if (
      (row.kind === "listing") !== (row.area === "market") ||
      (row.kind === "event" && row.area !== "tourism_events")
    )
      throw new FoundationStaffReadError(503);
    const post = parseRestoredOwnerPost(row.review);
    const live = parseRestoredOwnerPost(row.live);
    if (
      post &&
      (!row.claim?.mine ||
        !row.owner_id ||
        post.id !== row.id ||
        post.revision !== row.revision ||
        post.kind !== row.kind ||
        post.area !== row.area ||
        post.edit_of !== row.edit_of ||
        post.status !== "pending_moderation")
    )
      throw new FoundationStaffReadError(503);
    if (
      live &&
      (!post || live.id !== row.edit_of || live.edit_of !== null || live.kind !== post.kind)
    )
      throw new FoundationStaffReadError(503);
    if (!post && (row.owner_id || row.owner_name || live)) throw new FoundationStaffReadError(503);
    const values = post ? restoredOwnerPostRow(post, row.owner_id!) : {};
    const current = live ? restoredOwnerPostRow(live, row.owner_id!) : null;
    const area = restoredArea(row.area);
    const areaName = areaLabel(row.area);
    const contentType = restoredContentType(row.kind);
    // The owner projection is runtime-validated above, including media keys,
    // canonical price and supplemental presentation. Whitelist rendering data
    // through the same established owner-to-selected-form adapter.
    const item = {
      ...values,
      id: row.id,
      title: post?.content.title ?? row.title ?? "Untitled post",
      created_at: row.created_at,
      updated_at: row.updated_at,
      status: "pending_moderation",
      area,
      areaLabel: areaName,
      contentType,
      category: row.category,
      itemType: `${row.kind === "listing" ? "Listing" : row.kind === "event" ? "Event" : row.area === "tourism_events" ? "Tourism business" : "Business"}${row.edit_of ? " edit" : ""}`,
      isEditRequest: row.edit_of !== null,
      ...(post ? { owner_name: row.owner_name, own_post: row.owner_id === accountId } : {}),
      ...(row.edit_of ? { targetId: row.edit_of } : {}),
      ...(post && row.claim?.mine
        ? {
            foundation: {
              expectedRevision: post.revision,
              claimGeneration: row.claim.generation!,
              claimNonce: row.claim.nonce!,
            },
          }
        : {}),
      ...(current
        ? { current_snapshot: current, change_summary: getContentEditChanges(current, values) }
        : {}),
    } as ModerationItem;
    if (row.claim)
      claims[`${claimTypeOf(item)}:${row.id}`] = {
        mine: row.claim.mine,
        holderName: row.claim.holderName,
        expiresAt: row.claim.expiresAt,
      };
    return item;
  });
  return {
    allItems,
    claims,
    myClaims: facts.my_claims,
    totalWaiting: facts.total,
    failedAreas: [] as string[],
  };
}
const staffVideoLengths = z
  .array(
    z.strictObject({
      post_id: z.uuid(),
      duration_ms: z.number().int().min(1).max(120999).nullable(),
    })
  )
  .max(500);
/**
 * For the posts the reviewer has claimed: each video's stored length in whole
 * seconds (null when not recorded), in the post's media order
 * (api.get_frontend_staff_video_lengths). A hint for the reviewer only, so a
 * failed read leaves it out instead of failing the queue.
 */
async function readStaffVideoLengths(api: FoundationAuthenticatedApi, postIds: string[]) {
  const lengths = new Map<string, { seconds: number | null }[]>();
  if (postIds.length === 0) return lengths;
  try {
    const result = await api.rpc(
      "get_frontend_staff_video_lengths",
      { p_posts: postIds.slice(0, 50) },
      { get: false }
    );
    if (result.error) throw new Error(result.error.code ?? "read failed");
    for (const row of staffVideoLengths.parse(result.data)) {
      const seconds = row.duration_ms === null ? null : Math.floor(row.duration_ms / 1000);
      lengths.set(row.post_id, [...(lengths.get(row.post_id) ?? []), { seconds }]);
    }
  } catch (error) {
    log.warn("Video lengths unavailable", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return lengths;
}
export async function readStaffModerationQueue(
  api: FoundationAuthenticatedApi,
  accountId: string,
  area?: FoundationArea
) {
  const result = await api.rpc(
    "get_frontend_staff_moderation_queue",
    { ...(area ? { p_area: area } : {}), p_limit: 50 },
    { get: false }
  );
  if (result.error)
    throw new FoundationStaffReadError(
      result.error.code === "42501" ? 403 : 503,
      result.error.code === "42501"
    );
  const queue = parseStaffModerationQueue(result.data, accountId);
  const claimedItems = queue.allItems.filter(
    (i) => queue.claims[`${claimTypeOf(i)}:${i.id}`]?.mine
  );
  const claimedListingIds = claimedItems
    .filter((i) => i.contentType === "listing")
    .map((i) => i.id);
  // The posts the reviewer holds that have a video (the queue shows review
  // data only for those).
  const withVideo = claimedItems
    .filter((i) => (i.videos?.length ?? 0) > 0 || Boolean(i.cover_video))
    .map((i) => i.id);
  const [facts, held, lengths, sellers] = await Promise.all([
    // Copy a post: where each listing the reviewer holds was
    // copied from. Only the reviewer's own current claims (at most 20) are asked for.
    readStaffCopyFacts(api, claimedListingIds),
    // Videos the server still converts: the reviewer plays them through the
    // signed-in route and sees that the post waits for them (approval is
    // refused until they are converted, internal.moderate_post).
    readHeldVideos(api, withVideo),
    // Each video's stored length.
    readStaffVideoLengths(api, withVideo),
    // The seller's history and social sharing answer.
    readStaffSellerFacts(
      api,
      claimedItems.map((i) => i.id)
    ),
  ]);
  for (const item of queue.allItems) {
    const found = facts.get(item.id);
    if (found) item.copy_facts = found;
    const seller = sellers.get(item.id);
    if (seller) item.seller_facts = seller;
  }
  queue.allItems = queue.allItems.map((item) => withHeldVideos(item, item.id, held.get(item.id)));
  for (const item of queue.allItems) {
    const found = lengths.get(item.id);
    if (found)
      item.video_lengths = {
        // contentType "promotion" is the row's kind "event" (restoredContentType).
        limitSeconds: videoLimitSeconds(item.contentType === "promotion" ? "event" : "other"),
        videos: found,
      };
  }
  return queue;
}
