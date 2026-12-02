import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { VIDEO_KEY, type HeldVideoState } from "../media/video-copies";
import { createLogger } from "../utils/logger";

/**
 * Videos the server still converts (video plan, phase 3): an upload outside
 * the keep rule, or a MOV, stays in the private bucket until the video copies
 * job stores the converted file at its public address
 * (src/lib/foundation/media-upload.ts). Like YouTube or Instagram, such a
 * video is never shown publicly while it is processed: staff cannot approve
 * its post (internal.moderate_post), and the post's owner and reviewing
 * staff play it through /api/media/held, a signed-in, uncached route.
 * api.held_videos (update 20261201160000_video_copy_retries.sql) names them.
 *
 * A withheld video (its post taken down by staff: its files moved to the
 * private bucket until the hold is released, update
 * 20261202091521_video_copies_simplify.sql) plays the same way for the
 * appeal, named by api.withheld_videos, with no "processing" message.
 */
const log = createLogger("HeldVideos");

/** 'withheld': private while its post is taken down (no processing message). */
export type HeldVideo = { objectKey: string; state: HeldVideoState | "withheld" };

const rows = z
  .array(
    z.strictObject({
      post_id: z.uuid(),
      object_key: z.string().regex(VIDEO_KEY),
      state: z.enum(["processing", "failed"]),
    })
  )
  .max(1000);
const withheldRows = z
  .array(z.strictObject({ post_id: z.uuid(), object_key: z.string().regex(VIDEO_KEY) }))
  .max(1000);

/**
 * The held and withheld videos of these posts that the caller may see (their
 * own posts, or any post for staff who can view the review queues: update
 * 20261202091521_video_copies_simplify.sql). A read that fails (or a
 * database without the command) leaves them out: the post then shows its
 * public address, as before.
 */
export async function readHeldVideos(
  api: FoundationAuthenticatedApi,
  postIds: string[]
): Promise<Map<string, HeldVideo[]>> {
  const held = new Map<string, HeldVideo[]>();
  const add = (postId: string, video: HeldVideo) =>
    held.set(postId, [...(held.get(postId) ?? []), video]);
  const read = async (command: "held_videos" | "withheld_videos", posts: string[]) => {
    try {
      const result = await api.rpc(command, { p_posts: posts }, { get: false });
      if (result.error) throw new Error(result.error.code ?? "read failed");
      return result.data;
    } catch (error) {
      log.warn("Held videos unavailable", {
        command,
        error: error instanceof Error ? error.message : "unknown",
      });
      return [];
    }
  };
  const ids = [...new Set(postIds)];
  for (let start = 0; start < ids.length; start += 50) {
    const posts = ids.slice(start, start + 50);
    const [processing, withheld] = await Promise.all([
      read("held_videos", posts),
      read("withheld_videos", posts),
    ]);
    const heldParsed = rows.safeParse(processing);
    const withheldParsed = withheldRows.safeParse(withheld);
    if (!heldParsed.success || !withheldParsed.success)
      log.warn("Held videos unavailable", { error: "unexpected rows" });
    for (const row of heldParsed.data ?? [])
      add(row.post_id, { objectKey: row.object_key, state: row.state });
    for (const row of withheldParsed.data ?? [])
      add(row.post_id, { objectKey: row.object_key, state: "withheld" });
  }
  return held;
}

/** The signed-in address of a held video. */
export function heldVideoUrl(postId: string, objectKey: string) {
  return `/api/media/held/${postId}/${objectKey.slice("media/".length)}`;
}

/**
 * A post row for its owner or staff, with each held or withheld video's
 * address replaced by its signed-in one and `video_status` set when a video
 * is still processed ('failed' when any gave up; none for a withheld one).
 */
export function withHeldVideos<T extends { videos?: unknown; cover_video?: unknown }>(
  row: T,
  postId: string,
  held: HeldVideo[] | undefined
): T & { video_status?: HeldVideoState } {
  if (!held?.length) return row;
  const swap = (url: unknown) => {
    if (typeof url !== "string") return url;
    const found = held.find((video) => url.split(/[?#]/)[0].endsWith(`/${video.objectKey}`));
    return found ? heldVideoUrl(postId, found.objectKey) : url;
  };
  const processing = held.filter((video) => video.state !== "withheld");
  return {
    ...row,
    ...(Array.isArray(row.videos) ? { videos: row.videos.map(swap) } : {}),
    ...("cover_video" in row ? { cover_video: swap(row.cover_video) } : {}),
    ...(processing.length > 0
      ? {
          video_status: processing.some((video) => video.state === "failed")
            ? ("failed" as const)
            : ("processing" as const),
        }
      : {}),
  };
}
