import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { SOCIAL_SHARE_WORDING_VERSION } from "@/lib/social-share";

/** Saves the member's answer to sharing one of their saved posts on our social
 * media (My posts and the copy form), with the wording version they saw. */
export function saveSocialShareChoice(postId: string, granted: boolean): Promise<Response> {
  return fetch("/api/foundation/social-share", {
    method: "POST",
    credentials: "same-origin",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ postId, granted, wording_version: SOCIAL_SHARE_WORDING_VERSION }),
  });
}

/** The route's message for a refused or failed save. */
export async function socialShareSaveError(response: Response): Promise<string> {
  const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof error === "string" && error.trim()
    ? error
    : "Your social media sharing choice could not be saved. Try again.";
}
