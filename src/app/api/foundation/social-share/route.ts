import type { NextRequest } from "next/server";
import { handleSocialShareChange } from "@/lib/foundation/social-share-choices";

/** The member's answer to sharing one of their posts on our social media
 * (My posts and the copy form). */
export function POST(request: NextRequest) {
  return handleSocialShareChange(request);
}
