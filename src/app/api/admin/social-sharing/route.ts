import type { NextRequest } from "next/server";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import {
  changeSocialSharePosting,
  socialSharePostingRefusal,
} from "@/lib/foundation/social-share-postings";

const log = createLogger("SocialSharePostings");

/**
 * POST /api/admin/social-sharing { action: "mark" | "clear", postId, platform }
 *
 * Records that staff posted a shared post on one of our social media accounts
 * (Facebook, Instagram, TikTok, YouTube), or took it down. Same-origin, CSRF
 * and a per-client rate limit (handleFoundationOwnerRoute); the database
 * checks the caller holds social:share (admins, with an authenticator code
 * from the last 12 hours), that a marked post may be shared now, and records
 * who and when.
 */
export async function POST(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "admin:social-sharing",
    mutate: true,
    maxBytes: 1024,
    signInMessage: "Sign in to manage social sharing",
    unavailableMessage: "This could not be saved. Reload the page before trying again.",
    refusal: socialSharePostingRefusal,
    command: changeSocialSharePosting,
  });
}
