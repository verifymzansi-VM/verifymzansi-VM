"use client";

import { withCsrfHeaders } from "@/lib/utils/csrf-client";

/** Bulk actions on the member's own posts (plan B4, part 3). */
export type PostBulkAction = "pause" | "reactivate" | "mark_sold" | "send_for_review";
export const POST_BULK_LIMIT = 50;
/** Deletes go one request per post and share the post actions' limit of 30
 * a minute, so at most 20 are deleted at a time. */
export const POST_BULK_DELETE_LIMIT = 20;

export const POST_BULK_LABELS: Record<PostBulkAction, string> = {
  pause: "Pause",
  reactivate: "Reactivate",
  mark_sold: "Mark sold",
  send_for_review: "Send for review",
};

export type PostBulkResult =
  { id: string; ok: true; status: string | null } | { id: string; ok: false; message: string };

/**
 * Runs one bulk action on up to 50 posts per request (POST /api/content/bulk)
 * and returns one answer per post. A request that fails as a whole answers
 * each of its posts with its message.
 */
export async function runPostBulkAction(
  action: PostBulkAction,
  posts: { id: string; revision: number }[]
): Promise<PostBulkResult[]> {
  const answers: PostBulkResult[] = [];
  for (let i = 0; i < posts.length; i += POST_BULK_LIMIT) {
    const chunk = posts.slice(i, i + POST_BULK_LIMIT);
    let message = "The action could not be confirmed. Reload your posts and try again.";
    try {
      const res = await fetch("/api/content/bulk", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          action,
          posts: chunk.map((post) => ({ id: post.id, expectedRevision: post.revision })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.results)) {
        answers.push(...(data.results as PostBulkResult[]));
        continue;
      }
      if (typeof data.error === "string") message = data.error;
    } catch {
      message = "Network error. Please try again.";
    }
    answers.push(...chunk.map((post) => ({ id: post.id, ok: false as const, message })));
  }
  return answers;
}

/**
 * Deletes the ticked posts one by one through the same request as a single
 * delete (POST /api/content/delete, with its ownership and revision checks)
 * and answers each post. One that fails does not stop the others.
 */
export async function runPostBulkDelete(
  posts: {
    id: string;
    revision: number;
    area: string;
    contentType: "listing" | "business" | "promotion";
  }[]
): Promise<PostBulkResult[]> {
  const answers: PostBulkResult[] = [];
  for (const post of posts.slice(0, POST_BULK_DELETE_LIMIT)) {
    let message = "This post could not be deleted. Reload your posts and try again.";
    try {
      const res = await fetch("/api/content/delete", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          itemId: post.id,
          area: post.area,
          contentType: post.contentType,
          expectedRevision: post.revision,
          operationId: crypto.randomUUID(),
        }),
      });
      if (res.ok) {
        answers.push({ id: post.id, ok: true, status: "deleted" });
        continue;
      }
      const data = await res.json().catch(() => ({}));
      if (typeof data.error === "string") message = data.error;
    } catch {
      message = "Network error. Please try again.";
    }
    answers.push({ id: post.id, ok: false, message });
  }
  return answers;
}
