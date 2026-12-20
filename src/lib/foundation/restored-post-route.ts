import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hasDatabaseMessage, hasDatabaseReason } from "./error-reasons";
import { videoLengthRefusalMessage } from "./video-length-refusal";
import { DUPLICATE_EVENT_MESSAGE } from "./post-submission";
import { collectionArea } from "./areas";
import { handleFoundationOwnerRoute, type FoundationRefusal } from "@/lib/foundation/owner-route";
import { readFoundationAccountContext, FoundationAccountContextError } from "./account-context";
import { readFoundationOwnerDashboard } from "./owner-dashboard";
import { createFoundationServiceApi } from "./service-api";
import { buildRestoredPostInput, RestoredPostInputError } from "./restored-post-input";
import { LocalityInputError } from "./restored-locality";
import { SOCIAL_SHARE_WORDING } from "../social-share";
import { resolveOwnedMedia, OwnedMediaError } from "./owned-media";
import { readHeldVideos, withHeldVideos } from "./held-videos";
import {
  listRestoredOwnerPosts,
  readRestoredOwnerPost,
  restoredOwnerPostRow,
} from "./restored-owner-posts";
import { restoredPublicDetail } from "./marketplace-server";
import { restoredPublicRow, type PublicCollection } from "./marketplace-read";
import { checkPublicReadLimit } from "../utils/rate-limit";
import { createLogger } from "../utils/logger";
import type { Json } from "../../../database/foundation/api.types";
const log = createLogger("RestoredPostCommands");
class PostRefusal extends Error {
  override name = "PostRefusal";
  constructor(readonly refusal: FoundationRefusal) {
    super(refusal.error);
  }
}
function fail(
  error: { code?: string; details?: string | null; message?: string; hint?: string | null },
  collection: PublicCollection
): never {
  const videoLength = videoLengthRefusalMessage(error);
  if (videoLength)
    throw new PostRefusal({ status: 422, error: videoLength, reason: "video_length" });
  if (hasDatabaseReason(error, "posting_verification_required"))
    throw new PostRefusal({
      status: 403,
      error: "Verification required",
      code: "verification_required",
      reason: "Complete verification before posting.",
    });
  if (error.code === "42501")
    throw new PostRefusal({
      status: 403,
      error: "Post access is unavailable",
      reason: "post_access_unavailable",
    });
  if (hasDatabaseReason(error, "slug_conflict"))
    throw new PostRefusal({
      status: 409,
      error: "Business slug already in use",
      reason: "Choose a different URL slug for this business.",
      details: { slug: "This URL slug is already taken." },
    });
  if (hasDatabaseReason(error, "posting_terms_required", "posting_terms_changed"))
    throw new PostRefusal({
      status: 409,
      error: "Review and accept the current posting terms before submitting",
      reason: "posting_terms_required",
    });
  if (error.code === "PT402")
    throw new PostRefusal({
      status: 403,
      error: "An active posting plan is required",
      reason: "Choose a posting plan to continue.",
      redirectUrl: `/pricing?area=${collectionArea(collection)}`,
    });
  if (error.code === "PT409" && hasDatabaseMessage(error, "postCannotBeEditedNow"))
    throw new PostRefusal({
      status: 409,
      error: "You can edit this post after it has been reviewed.",
      reason: "post_in_review",
    });
  if (error.code === "PT409" && hasDatabaseReason(error, "duplicate_event"))
    throw new PostRefusal({
      status: 409,
      error: DUPLICATE_EVENT_MESSAGE,
      reason: "duplicate_event",
    });
  if (error.code === "PT409")
    throw new PostRefusal({
      status: 409,
      error: hasDatabaseMessage(error, "postingCapacityInUse")
        ? "Your available slots or allowance for new posts are used. Check your posting plan."
        : "Your post or posting allowance changed. Reload your posts before retrying.",
      reason: hasDatabaseMessage(error, "postingCapacityInUse") ? "posting_limit" : "post_changed",
    });
  if (error.code === "PT429")
    throw new PostRefusal({
      status: 429,
      error: "Your posting allowance has been reached",
      reason: "posting_limit",
    });
  // The database's 12-month limit for free events (20261125150215); the form
  // already refuses such a start, so this is only for a stale form.
  if (error.code === "22023" && hasDatabaseReason(error, "event_too_far_ahead"))
    throw new PostRefusal({
      status: 422,
      error: "Events can start at most 12 months ahead.",
      reason: "event_too_far_ahead",
    });
  // The social media sharing answer (20261205214500_post_social_share_choice.sql):
  // the forms send it only on a new post whose terms offer sharing, so these
  // are only for a stale or altered form.
  if (error.code === "22023" && hasDatabaseReason(error, "social_share_unavailable"))
    throw new PostRefusal({
      status: 409,
      error: "Reload the page to see the current posting terms",
      reason: "social_share_unavailable",
    });
  if (error.code === "22023" && hasDatabaseReason(error, "social_share_not_on_edit"))
    throw new PostRefusal({
      status: 422,
      error: "Choose social media sharing for a saved post in your dashboard",
      reason: "social_share_not_on_edit",
    });
  if (error.code === "22023" && hasDatabaseReason(error, "social_share_invalid"))
    throw new PostRefusal({
      status: 422,
      error: SOCIAL_SHARE_WORDING.error,
      reason: "social_share_invalid",
    });
  if (error.code === "22023" || error.code === "23514")
    throw new PostRefusal({
      status: 422,
      error: "Check the category, dates, media and posting allowance before submitting",
      reason: "invalid_post",
    });
  throw new Error("Post command unavailable");
}
function refusal(error: unknown): FoundationRefusal | null {
  if (error instanceof OwnedMediaError)
    return { status: error.status, error: error.message, reason: "media_unavailable" };
  if (error instanceof PostRefusal) return error.refusal;
  if (error instanceof z.ZodError)
    return {
      status: 422,
      error: error.issues[0]?.message ?? "Check your post details",
      reason: "invalid_post",
      issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  if (error instanceof RestoredPostInputError || error instanceof LocalityInputError)
    return { status: 422, error: error.message, reason: "invalid_post" };
  if (error instanceof FoundationAccountContextError && error.reason === "forbidden")
    return {
      status: 403,
      error: "Account access is unavailable",
      reason: "account_access_unavailable",
    };
  return null;
}
export function handleRestoredPostMutation(
  request: NextRequest,
  collection: PublicCollection,
  id?: string
) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action:
      collection === "listings"
        ? id
          ? "listing_update"
          : "listing_create"
        : collection === "businesses"
          ? "business_create"
          : "promotion:create",
    mutate: true,
    maxBytes: 131072,
    unavailableMessage: "Your post could not be confirmed. Reload your posts before trying again.",
    signInMessage: "Sign in to manage your posts",
    refusal,
    command: async (api, input) => {
      if (id && !z.uuid().safeParse(id).success)
        throw new PostRefusal({ status: 404, error: "Post not found", reason: "post_not_found" });
      const account = await readFoundationAccountContext(api);
      const record = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
      let fallback: { province: string; city: string } | undefined;
      if (collection === "businesses" && (!record.location_province || !record.location_city)) {
        const snapshot = await readFoundationOwnerDashboard(api, account.account_id);
        const province = snapshot.profile_facts.location_province,
          city = snapshot.profile_facts.location_city;
        if (province && city) fallback = { province, city };
      }
      const normalized = buildRestoredPostInput(collection, input, fallback, !!id, account.phone);
      const references = await resolveOwnedMedia(api, {
        keys: [...normalized.media, ...normalized.presentation_media].map((m) => m.object_key),
      });
      const byKey = new Map(references.map((m) => [m.object_key, m]));
      const bind = <T extends { object_key: string; purpose: string }>(items: T[]) =>
        items.map(({ object_key, ...item }) => {
          const found = byKey.get(object_key);
          if (!found || (item.purpose === "video") !== (found.kind === "video"))
            throw new RestoredPostInputError(
              "Use your own finished uploads of the correct media type"
            );
          return { ...item, object_id: found.object_id };
        });
      const target = id?.toLowerCase();
      const payload = {
        ...normalized,
        media: bind(normalized.media),
        presentation_media: bind(normalized.presentation_media),
        ...(target ? { target_id: target } : {}),
      };
      const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      const service = createFoundationServiceApi();
      const staged = await service.rpc("stage_frontend_post_command", {
        p_owner: account.account_id,
        p_request: normalized.request_id,
        p_digest: digest,
        p_payload: payload as unknown as Json,
      });
      if (staged.error) fail(staged.error, collection);
      if (staged.data !== true) throw new Error("Post stage unavailable");
      // A lost completion reply is resolved by the persisted receipt on an
      // explicit retry. Neither command is automatically replayed here.
      const consumed = await api.rpc(
        "consume_frontend_post_command",
        { p_request: normalized.request_id },
        { get: false }
      );
      if (consumed.error) fail(consumed.error, collection);
      const result = z
        .strictObject({
          id: z.uuid(),
          status: z.enum(["pending_moderation", "draft", "rejected", "paused", "expired", "sold"]),
          revision: z.number().int().positive(),
          original_id: z.uuid(),
          edit_of: z.uuid().nullable(),
        })
        .parse(consumed.data);
      if (target && result.original_id !== target) throw new Error("Post command changed");
      return {
        success: true,
        pendingReview: result.status === "pending_moderation",
        id: result.original_id,
        status: result.status,
        revision: result.revision,
        editId: result.edit_of ? result.id : null,
        ...(collection === "businesses" ? { business: { id: result.original_id } } : {}),
        ...(collection === "promotions" ? { promotion: { id: result.original_id } } : {}),
      };
    },
  });
}
export async function handleRestoredPostRead(
  request: NextRequest,
  collection: PublicCollection,
  id: string
) {
  const kind =
    collection === "listings" ? "listing" : collection === "businesses" ? "business" : "event";
  const key =
    collection === "listings" ? "listing" : collection === "businesses" ? "business" : "promotion";
  if (collection !== "listings" && request.nextUrl.searchParams.get("owner") !== "1") {
    const rate = checkPublicReadLimit(request, `${collection}:detail`, 120);
    if (rate.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
          status: 429,
          headers: {
            "Cache-Control": "private, no-store",
            "Retry-After": String(rate.retryAfter ?? 60),
          },
        }
      );
    }
    if (!z.uuid().safeParse(id).success)
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    try {
      const post = await restoredPublicDetail(id);
      if (!post || post.kind !== kind)
        return NextResponse.json({ error: "Post not found" }, { status: 404 });
      return NextResponse.json(
        { [key]: restoredPublicRow(post, post) },
        {
          headers: {
            "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
          },
        }
      );
    } catch {
      return NextResponse.json({ error: "Post is temporarily unavailable" }, { status: 503 });
    }
  }
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "inbox:read",
    mutate: false,
    requireCaller: true,
    unavailableMessage: "Your post is temporarily unavailable",
    signInMessage: "Sign in to manage your posts",
    refusal,
    command: async (api, _input, caller) => {
      if (!z.uuid().safeParse(id).success)
        throw new PostRefusal({ status: 404, error: "Post not found", reason: "post_not_found" });
      const [account, post] = await Promise.all([
        caller?.account ? Promise.resolve(caller.account) : readFoundationAccountContext(api),
        readRestoredOwnerPost(api, id),
      ]);
      if (!post || post.kind !== kind)
        throw new PostRefusal({ status: 404, error: "Post not found", reason: "post_not_found" });
      const hasVideo = post.media.some((m) => m.kind === "video");
      const held = hasVideo ? await readHeldVideos(api, [post.id]) : new Map();
      return {
        [key]: withHeldVideos(
          restoredOwnerPostRow(post, account.account_id),
          post.id,
          held.get(post.id)
        ),
      };
    },
  });
}
/** The signed-in member's own businesses (GET /api/businesses?mine=true), for
 * the "Link to Business" choice on the event edit form. The public list has
 * no owner, so it never serves this. */
export function handleRestoredOwnBusinesses(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "inbox:read",
    mutate: false,
    unavailableMessage: "Your businesses are temporarily unavailable",
    signInMessage: "Sign in to manage your posts",
    refusal,
    command: async (api) => {
      const posts = await listRestoredOwnerPosts(api, "business");
      return {
        businesses: posts
          .filter((post) => post.edit_of === null && post.status !== "archived")
          .map((post) => ({ id: post.id, business_name: post.content.title ?? "" })),
      };
    },
  });
}
