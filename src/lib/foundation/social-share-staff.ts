import "server-only";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { settleStaffCommand } from "./staff-command";

/**
 * Posts we may share on our social media, read only
 * (api.list_shareable_posts, 20261205214500_post_social_share_choice.sql):
 * live, publicly shown original posts whose poster said yes, and the posts
 * changed from yes to no in the last 30 days, whose shares come down. Admins
 * only (social:share). Never the poster or their contact details.
 */
const LIMIT = 500;
const kind = z.enum(["listing", "business", "event"]);
const area = z.enum(["market", "business", "tourism_events"]);
/** A submitted post always has a title; the column allows none while drafting. */
const title = z.string().min(1).max(120).nullable();
const publicPath = z.string().regex(/^\/(listing|mzansi-business|tourism-events)\/[0-9a-f-]{36}$/);
const shareable = z.strictObject({
  post_id: z.uuid(),
  kind,
  area,
  title,
  public_path: publicPath,
  shared_since: z.iso.datetime({ offset: true }),
});
const withdrawn = z.strictObject({
  post_id: z.uuid(),
  kind: kind.nullable(),
  area: area.nullable(),
  title,
  public_path: publicPath.nullable(),
  shared_since: z.iso.datetime({ offset: true }),
  withdrawn_at: z.iso.datetime({ offset: true }),
});
const answer = z.strictObject({
  shareable: z.array(shareable).max(LIMIT),
  withdrawn_recently: z.array(withdrawn).max(LIMIT),
});

export type ShareablePost = {
  postId: string;
  area: z.infer<typeof area>;
  title: string | null;
  publicPath: string;
  sharedSince: string;
};
export type WithdrawnShare = {
  postId: string;
  area: z.infer<typeof area> | null;
  /** Null once the post itself is gone. */
  title: string | null;
  publicPath: string | null;
  sharedSince: string;
  withdrawnAt: string;
};
export type ShareablePosts = {
  shareable: ShareablePost[];
  withdrawnRecently: WithdrawnShare[];
  /** A list reached the read's limit: more may exist. */
  truncated: boolean;
};

export async function readShareablePosts(api: FoundationAuthenticatedApi): Promise<ShareablePosts> {
  const result = await settleStaffCommand(
    api.rpc("list_shareable_posts", { p_limit: LIMIT }, { get: false }),
    answer
  );
  return {
    shareable: result.shareable.map((post) => ({
      postId: post.post_id,
      area: post.area,
      title: post.title,
      publicPath: post.public_path,
      sharedSince: post.shared_since,
    })),
    withdrawnRecently: result.withdrawn_recently.map((post) => ({
      postId: post.post_id,
      area: post.area,
      title: post.title,
      publicPath: post.public_path,
      sharedSince: post.shared_since,
      withdrawnAt: post.withdrawn_at,
    })),
    truncated: result.shareable.length === LIMIT || result.withdrawn_recently.length === LIMIT,
  };
}
