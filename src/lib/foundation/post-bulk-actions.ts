import "server-only";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { createLogger } from "../utils/logger";

const log = createLogger("OwnerPostBulkActions");

/** Bulk actions on the member's own posts (plan B4, part 3). */
export const POST_BULK_ACTIONS = ["pause", "reactivate", "mark_sold", "send_for_review"] as const;
export const POST_BULK_MAX = 50;

export const postBulkActionInput = z.strictObject({
  operationId: z.uuid(),
  action: z.enum(POST_BULK_ACTIONS),
  posts: z
    .array(
      z.strictObject({
        id: z.uuid(),
        expectedRevision: z.number().int().min(1).max(2147483644),
      })
    )
    .min(1)
    .max(POST_BULK_MAX)
    .refine((posts) => new Set(posts.map((p) => p.id.toLowerCase())).size === posts.length, {
      message: "Each post once",
    }),
});

const resultSchema = z.strictObject({
  action: z.enum(POST_BULK_ACTIONS),
  results: z
    .array(
      z.union([
        z.strictObject({
          id: z.uuid(),
          ok: z.literal(true),
          result: z.record(z.string(), z.unknown()),
        }),
        z.strictObject({
          id: z.uuid(),
          ok: z.literal(false),
          code: z.string().regex(/^[0-9A-Z]{5}$/),
          reason: z.string().max(2000).nullable(),
        }),
      ])
    )
    .max(POST_BULK_MAX),
});

/** Why one post of a bulk action was not changed, in the member's words. */
export function postBulkRefusal(code: string, reason: string | null): string {
  if (code === "PT423") return "Hidden while our team reviews it.";
  if (code === "42501") return "This post is not yours or no longer exists.";
  if (code === "PT402") return "No free slot or plan covers this post.";
  if (code === "PT429") return "Your posting allowance has been reached.";
  if (code === "PT409" && reason === "post_report_open")
    return "Someone reported this post; wait for our team to look at it.";
  if (code === "PT409" && reason === "posting_terms_required")
    return "Accept the current posting terms on the post's Edit page first.";
  if (code === "PT409") return "This post changed or cannot do this now. Reload your posts.";
  if (code === "22023" || code === "23514") return "Check this post's details in the edit form.";
  return "This post could not be changed. Try again.";
}

/**
 * POST /api/content/bulk: pause, reactivate, mark sold or send for review up to
 * 50 of the member's own posts in one request (api.run_my_post_bulk_action).
 * Each post goes through the same database rules as one post; one that fails
 * does not stop the others. Repeating the same operationId returns the same
 * answers.
 */
export function handlePostBulkAction(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "inbox:update",
    mutate: true,
    maxBytes: 8192,
    unavailableMessage: "The action could not be confirmed. Reload your posts before trying again.",
    signInMessage: "Sign in to manage your posts",
    refusal: (error) =>
      error instanceof z.ZodError
        ? {
            status: 422,
            error: "Reload your posts before continuing",
            reason: "invalid_post_action",
          }
        : null,
    command: async (api, input) => {
      const value = postBulkActionInput.parse(input);
      const result = await api.rpc(
        "run_my_post_bulk_action",
        {
          p_request: value.operationId,
          p_action: value.action,
          p_posts: value.posts.map((p) => ({
            id: p.id.toLowerCase(),
            revision: p.expectedRevision,
          })),
        },
        { get: false }
      );
      if (result.error) throw result.error;
      const answer = resultSchema.parse(result.data);
      return {
        action: answer.action,
        results: answer.results.map((r) =>
          r.ok
            ? {
                id: r.id,
                ok: true as const,
                status: typeof r.result.status === "string" ? r.result.status : null,
              }
            : {
                id: r.id,
                ok: false as const,
                code: r.code,
                message: postBulkRefusal(r.code, r.reason),
              }
        ),
      };
    },
  });
}
