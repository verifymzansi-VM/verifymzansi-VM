import type { NextRequest } from "next/server";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { staffCommandRefusal } from "@/lib/foundation/staff-command";
import {
  readStaffLivePosts,
  staffLivePostsInput,
  takeDownPost,
} from "@/lib/foundation/staff-live-posts";

const log = createLogger("AdminLivePosts");

/**
 * POST /api/admin/live-posts
 *
 * Lists the live posts of one area, or takes one down. Always a POST, so what
 * staff search for never sits in a URL or a log line. Same-origin, CSRF and a
 * per-client rate limit (handleFoundationOwnerRoute); the database checks the
 * staff member's permission for each.
 */
export async function POST(request: NextRequest) {
  return handleFoundationOwnerRoute<unknown>({
    request,
    log,
    action: "admin:live-posts",
    mutate: true,
    signInMessage: "Sign in to see live posts",
    unavailableMessage: "That could not be confirmed. Search again before continuing.",
    refusal: staffCommandRefusal,
    command: async (api, input) => {
      const value = staffLivePostsInput.parse(input);
      return value.action === "list" ? readStaffLivePosts(api, value) : takeDownPost(api, value);
    },
  });
}
