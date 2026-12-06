import "server-only";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleFoundationOwnerRoute, type FoundationRefusal } from "./owner-route";
import { hasDatabaseReason } from "./error-reasons";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { createLogger } from "../utils/logger";
import { SOCIAL_SHARE_WORDING_VERSION } from "../social-share";

const log = createLogger("SocialShareChoices");

/** Sharing posts on our social media (social media plan, WP5; database update
 * 20261205214500_post_social_share_choice.sql). */
const choice = z.strictObject({
  post_id: z.uuid(),
  granted: z.boolean(),
  recorded_at: z.iso.datetime({ offset: true }),
});
const choices = z.strictObject({
  available: z.boolean(),
  terms_accepted: z.boolean(),
  items: z.array(choice).max(10000),
});
export type SocialShareChoices = {
  /** The current posting terms offer sharing. */
  available: boolean;
  /** The member has accepted the current posting terms. */
  termsAccepted: boolean;
  /** Each original post's latest answer; a post without one reads as no. */
  answers: Record<string, boolean>;
};

/**
 * The member's answers for My posts (api.list_my_post_social_share_choices),
 * read once by the page. A failed read hides the sharing line.
 */
export async function readMySocialShareChoices(
  api: FoundationAuthenticatedApi
): Promise<SocialShareChoices | null> {
  try {
    const result = await api.rpc("list_my_post_social_share_choices", {}, { get: false });
    if (result.error) throw new Error(result.error.code ?? "read failed");
    const parsed = choices.parse(result.data);
    return {
      available: parsed.available,
      termsAccepted: parsed.terms_accepted,
      answers: Object.fromEntries(parsed.items.map((item) => [item.post_id, item.granted])),
    };
  } catch (error) {
    log.warn("Social media sharing choices unavailable", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

class ShareRefusal extends Error {
  override name = "ShareRefusal";
  constructor(readonly refusal: FoundationRefusal) {
    super(refusal.error);
  }
}

const change = z.strictObject({
  postId: z.uuid().transform((value) => value.toLowerCase()),
  granted: z.boolean(),
  wording_version: z.literal(SOCIAL_SHARE_WORDING_VERSION),
});

type DatabaseError = { code?: string; details?: string | null; message?: string };
function refuse(error: DatabaseError): never {
  if (hasDatabaseReason(error, "social_share_unavailable"))
    throw new ShareRefusal({
      status: 409,
      error: "Sharing on our social media isn't offered right now. Reload the page.",
      reason: "social_share_unavailable",
    });
  if (hasDatabaseReason(error, "social_share_terms_required"))
    throw new ShareRefusal({
      status: 409,
      error: "Accept the current posting terms first.",
      reason: "posting_terms_required",
    });
  if (hasDatabaseReason(error, "social_share_limit"))
    throw new ShareRefusal({
      status: 429,
      error: "You've said yes for many posts today. Try again tomorrow.",
      reason: "social_share_limit",
    });
  if (hasDatabaseReason(error, "social_share_invalid"))
    throw new ShareRefusal({
      status: 422,
      error: "Reload the page and choose again.",
      reason: "social_share_invalid",
    });
  if (error.code === "42501")
    throw new ShareRefusal({
      status: 403,
      error: "You can choose only for your own posts while your account is active.",
      reason: "post_access_unavailable",
    });
  throw new Error("Social media sharing choice unavailable");
}

/**
 * POST /api/foundation/social-share { postId, granted, wording_version }: the
 * member's new answer for one of their own posts, from My posts or the copy
 * form (api.set_my_post_social_share_choice). The database checks the post,
 * the posting terms, the account and the daily limit.
 */
export function handleSocialShareChange(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "account:social-share",
    mutate: true,
    maxBytes: 1024,
    unavailableMessage: "Your choice could not be saved. Try again later.",
    signInMessage: "Sign in to manage your posts",
    refusal: (error) =>
      error instanceof ShareRefusal
        ? error.refusal
        : error instanceof z.ZodError
          ? { status: 422, error: "Reload the page and choose again.", reason: "invalid_choice" }
          : null,
    command: async (api, input) => {
      const { postId, granted, wording_version } = change.parse(input);
      const result = await api.rpc(
        "set_my_post_social_share_choice",
        { p_post: postId, p_granted: granted, p_wording_version: wording_version },
        { get: false }
      );
      if (result.error) refuse(result.error);
      const saved = choice.parse(result.data);
      if (saved.post_id !== postId) throw new Error("Social media sharing choice changed");
      return { postId: saved.post_id, granted: saved.granted };
    },
  });
}
