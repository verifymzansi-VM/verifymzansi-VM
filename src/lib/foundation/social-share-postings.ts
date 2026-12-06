import "server-only";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { hasDatabaseReason } from "./error-reasons";
import type { FoundationRefusal } from "./owner-route";
import { settleStaffCommand, staffCommandRefusal } from "./staff-command";
import { SOCIAL_PLATFORM_IDS, type SocialPlatform } from "../admin/social-sharing";

/**
 * Where staff posted shared posts on our own social media accounts
 * (20261206092356_social_share_postings.sql): api.list_social_share_postings
 * for the staff page, and api.mark_social_share_posting /
 * api.clear_social_share_posting for its buttons. Admins only (social:share).
 */
const LIMIT = 2000;
const platform = z.enum(SOCIAL_PLATFORM_IDS);
const timestamp = z.iso.datetime({ offset: true });
const publicPath = z.string().regex(/^\/(listing|mzansi-business|tourism-events)\/[0-9a-f-]{36}$/);
const mark = z.strictObject({
  post_id: z.uuid(),
  platform,
  posted_at: timestamp,
  posted_by_me: z.boolean(),
  posted_by_name: z.string().min(1).max(160).nullable(),
  kind: z.enum(["listing", "business", "event"]).nullable(),
  area: z.enum(["market", "business", "tourism_events"]).nullable(),
  title: z.string().min(1).max(120).nullable(),
  public_path: publicPath.nullable(),
  shareable: z.boolean(),
});
const answer = z.strictObject({ items: z.array(mark).max(LIMIT) });

export type SocialSharePosting = {
  postId: string;
  platform: SocialPlatform;
  postedAt: string;
  postedByMe: boolean;
  /** The staff member's short name; null once their profile is gone. */
  postedByName: string | null;
  area: "market" | "business" | "tourism_events" | null;
  /** Null once the post itself is gone. */
  title: string | null;
  publicPath: string | null;
  /** The post may still be shared (live, public, its poster's yes, no open report). */
  shareable: boolean;
};
export type SocialSharePostings = {
  items: SocialSharePosting[];
  /** The read reached its limit: more marks of posts that may still be
   * shared may exist. */
  truncated: boolean;
};

/** Every post and account currently marked as posted: those whose post may no
 * longer be shared first (the limit never hides a share to take down), then
 * the rest, each newest first. */
export async function readSocialSharePostings(
  api: FoundationAuthenticatedApi
): Promise<SocialSharePostings> {
  const result = await settleStaffCommand(
    api.rpc("list_social_share_postings", { p_limit: LIMIT }, { get: false }),
    answer
  );
  return {
    items: result.items.map((row) => ({
      postId: row.post_id,
      platform: row.platform,
      postedAt: row.posted_at,
      postedByMe: row.posted_by_me,
      postedByName: row.posted_by_name,
      area: row.area,
      title: row.title,
      publicPath: row.public_path,
      shareable: row.shareable,
    })),
    truncated: result.items.length === LIMIT,
  };
}

/** The route's request: mark or clear one post on one of our accounts. */
const socialSharePostingRequest = z.strictObject({
  action: z.enum(["mark", "clear"]),
  postId: z.uuid().transform((value) => value.toLowerCase()),
  platform,
});
const changed = z.strictObject({
  post_id: z.uuid(),
  platform,
  posted: z.boolean(),
  recorded_at: timestamp.nullable(),
  repeated: z.boolean(),
});

class PostingRefused extends Error {
  override name = "PostingRefused";
  constructor(readonly refusal: FoundationRefusal) {
    super(refusal.error);
  }
}

/** Records the post as posted on (mark) or removed from (clear) one account. */
export async function changeSocialSharePosting(api: FoundationAuthenticatedApi, input: unknown) {
  const request = socialSharePostingRequest.parse(input);
  const result = await api.rpc(
    request.action === "mark" ? "mark_social_share_posting" : "clear_social_share_posting",
    { p_post_id: request.postId, p_platform: request.platform },
    { get: false }
  );
  if (result.error && hasDatabaseReason(result.error, "social_share_not_shareable"))
    throw new PostingRefused({
      status: 409,
      error:
        "This post may not be shared now: its poster changed their answer, or it is no longer public. Reload the page.",
      reason: "social_share_not_shareable",
    });
  if (
    result.error?.code === "22023" &&
    hasDatabaseReason(result.error, "social_share_posting_invalid")
  )
    throw new PostingRefused(INVALID);
  const saved = await settleStaffCommand(Promise.resolve(result), changed);
  if (saved.post_id !== request.postId || saved.platform !== request.platform)
    throw new Error("Social share posting answer changed");
  return {
    postId: saved.post_id,
    platform: saved.platform,
    posted: saved.posted,
    recordedAt: saved.recorded_at,
  };
}

const INVALID: FoundationRefusal = {
  status: 422,
  error: "This post or account could not be recognised. Reload this page and try again.",
  reason: "social_share_posting_invalid",
};

/** The staff command refusals, worded for this page rather than a queue. */
function pageWording(refusal: FoundationRefusal): string {
  if (refusal.reason === "staff_mfa_required")
    return "Verify your authenticator again, then reload this page.";
  if (refusal.status === 403)
    return "Your staff access changed. Reload this page before continuing.";
  return "This could not be confirmed. Reload this page before trying again.";
}

/** Route refusals: this page's own, then the staff command refusals. */
export function socialSharePostingRefusal(error: unknown): FoundationRefusal | null {
  if (error instanceof PostingRefused) return error.refusal;
  if (error instanceof z.ZodError) return INVALID;
  const refusal = staffCommandRefusal(error);
  return refusal && { ...refusal, error: pageWording(refusal) };
}
