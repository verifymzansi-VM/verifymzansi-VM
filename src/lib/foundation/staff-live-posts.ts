import "server-only";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { restoredAreaSchema, foundationArea } from "./areas";
import { hasDatabaseReason } from "./error-reasons";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";

/**
 * The live posts of one area for staff, and taking one down without a report
 * first (20261221130000_admin_review_reads_and_take_down.sql). The database
 * checks queue:view for the list and content:hide (governors and admins) for
 * the take-down, which makes the same hold, notice and appeal as hiding a
 * reported post.
 */
export const staffLivePostsInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    area: restoredAreaSchema,
    query: z.string().trim().max(100).default(""),
    page: z.number().int().min(1).max(10000).default(1),
  }),
  z.strictObject({
    action: z.literal("take_down"),
    postId: z.uuid().transform((id) => id.toLowerCase()),
    revision: z.number().int().positive(),
    reason: z.string().trim().min(10).max(500),
  }),
]);
type Input = z.infer<typeof staffLivePostsInput>;

const answer = z.strictObject({
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.number().int().positive(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        kind: z.enum(["listing", "business", "event"]),
        area: z.enum(["market", "business", "tourism_events"]),
        category: z.string(),
        title: z.string(),
        owner_name: z.string().nullable(),
        mine: z.boolean(),
        published_at: z.iso.datetime({ offset: true }),
        revision: z.number().int().positive(),
        open_reports: z.number().int().nonnegative(),
      })
    )
    .max(25),
});

export type StaffLivePost = {
  id: string;
  href: string;
  title: string;
  ownerName: string | null;
  mine: boolean;
  publishedAt: string;
  revision: number;
  openReports: number;
};
export type StaffLivePosts = {
  total: number;
  page: number;
  pages: number;
  posts: StaffLivePost[];
};

const paths = { market: "listing", business: "mzansi-business", tourism_events: "tourism-events" };

export async function readStaffLivePosts(
  api: FoundationAuthenticatedApi,
  input: Extract<Input, { action: "list" }>
): Promise<StaffLivePosts> {
  const found = await settleStaffCommand(
    api.rpc(
      "get_frontend_staff_live_posts",
      { p_area: foundationArea(input.area), p_query: input.query, p_page: input.page },
      { get: false }
    ),
    answer
  );
  return {
    total: found.total,
    page: found.page,
    pages: Math.max(1, Math.ceil(found.total / found.page_size)),
    posts: found.items.map((post) => ({
      id: post.id,
      href: `/${paths[post.area]}/${post.id}`,
      title: post.title,
      ownerName: post.owner_name,
      mine: post.mine,
      publishedAt: post.published_at,
      revision: post.revision,
      openReports: post.open_reports,
    })),
  };
}

export async function takeDownPost(
  api: FoundationAuthenticatedApi,
  input: Extract<Input, { action: "take_down" }>
): Promise<{ takenDown: true }> {
  const result = await api.rpc(
    "take_down_frontend_post",
    { p_post: input.postId, p_expected_revision: input.revision, p_reason: input.reason },
    { get: false }
  );
  if (result.error && hasDatabaseReason(result.error, "independent_reviewer_required"))
    throw new FoundationStaffCommandError(
      403,
      "Another staff member must take this post down: it is your own post, or you reported it."
    );
  if (result.error?.code === "PT409")
    throw new FoundationStaffCommandError(
      409,
      "This post changed since the list was loaded. Search again and check it before taking it down."
    );
  await settleStaffCommand(
    Promise.resolve(result),
    z.object({ post_id: z.literal(input.postId), status: z.literal("taken_down") })
  );
  return { takenDown: true };
}
