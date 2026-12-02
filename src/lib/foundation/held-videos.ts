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
 */
const log = createLogger("HeldVideos");

export type HeldVideo = { objectKey: string; state: HeldVideoState };

const rows = z
  .array(
    z.strictObject({
      post_id: z.uuid(),
      object_key: z.string().regex(VIDEO_KEY),
      state: z.enum(["processing", "failed"]),
    })
  )
  .max(1000);

/**
 * The held videos of these posts that the caller may see (their own posts,
 * or any post for staff who can view the review queues: update
 * 20261202091521_video_copies_simplify.sql). A read that fails (or a
 * database without the command) leaves them out: the post then shows its
 * public address, as before.
 */
export async function readHeldVideos(
  api: FoundationAuthenticatedApi,
  postIds: string[]
): Promise<Map<string, HeldVideo[]>> {
  const held = new Map<string, HeldVideo[]>();
  const ids = [...new Set(postIds)];
  for (let start = 0; start < ids.length; start += 50) {
    try {
      const result = await api.rpc(
        "held_videos",
        { p_posts: ids.slice(start, start + 50) },
        { get: false }
      );
      if (result.error) throw new Error(result.error.code ?? "read failed");
      for (const row of rows.parse(result.data))
        held.set(row.post_id, [
          ...(held.get(row.post_id) ?? []),
          { objectKey: row.object_key, state: row.state },
        ]);
    } catch (error) {
      log.warn("Held videos unavailable", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
  return held;
}

/** The signed-in address of a held video. */
export function heldVideoUrl(postId: string, objectKey: string) {
  return `/api/media/held/${postId}/${objectKey.slice("media/".length)}`;
}

/**
 * A post row for its owner or staff, with each held video's address replaced
 * by its signed-in one and `video_status` set ('failed' when any gave up).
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
  return {
    ...row,
    ...(Array.isArray(row.videos) ? { videos: row.videos.map(swap) } : {}),
    ...("cover_video" in row ? { cover_video: swap(row.cover_video) } : {}),
    video_status: held.some((video) => video.state === "failed") ? "failed" : "processing",
  };
}
