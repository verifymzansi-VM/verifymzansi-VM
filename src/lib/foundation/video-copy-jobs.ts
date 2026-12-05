import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { FoundationServiceApi } from "./service-api";
import { cloudflareEdgePurge } from "./retention-jobs";
import { storePhotoDisplayCopies } from "./media-upload";
import { openImagesAllowance } from "../media/images-allowance";
import { variantKeysFor } from "../media/photo-variants";
import { getImageDimensions } from "../utils/image-dimensions";
import { privateBucket, publicBucket } from "../services/bucket-names";
import {
  deleteFromR2,
  deleteManyFromR2,
  getR2ObjectBytes,
  getR2ObjectStream,
  putR2Bytes,
} from "../services/storage";
import { MEDIA_CACHE_CONTROL, MAX_VIDEO_UPLOAD_BYTES } from "../media/upload-policy";
import { lightCopyKey, VIDEO_KEY, videoCopyKeys, type VideoCopy } from "../media/video-copies";
import { readVideoBytesFacts, type VideoFileFacts } from "../media/video-length";
import { videoRuleProblem } from "../media/video-rule";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { createLogger } from "../utils/logger";

/**
 * The app's side of the video copies job (video plan, phase 3). The video
 * copies Worker (workers/video-copies.ts) asks for a job, reads the video
 * through this app, has its container make the copies with FFmpeg and sends
 * each one here; the app checks the claim is still live, checks and stores
 * the copy, and ends the claim in the database (updates
 * 20261201090000_video_light_copies.sql, 20261201160000_video_copy_retries.sql
 * and 20261202091521_video_copies_simplify.sql).
 * The Worker holds no database or storage credentials.
 *
 * A converted video replaces its original at the video's own key, so every
 * page (public, the owner's and staff review) plays the converted file and
 * the original is gone: an upload that broke the keep rule (or a MOV) was
 * kept in the private bucket (src/lib/foundation/media-upload.ts), and is
 * deleted from there once the conversion is recorded.
 */
const log = createLogger("VideoCopyJobs");

/** Videos a run claims: one, so a run stays well inside its time limit. */
export const VIDEO_COPY_JOBS_PER_RUN = 1;
/** The light copy's short side (it is never larger than its original's). */
const LIGHT_SHORT_SIDE = 540;
/** A copy must last at least this share of its video (a size cap can cut one short). */
const MIN_LENGTH_SHARE = 0.95;
const PURGE_TIMEOUT_MS = 15_000;
/** The owner's recovery step once the job is fixed: fresh tries for videos that gave up. */
const REQUEUE = "select api.requeue_video_copies();";

const claimedJob = z.strictObject({
  object_id: z.uuid(),
  object_key: z.string().regex(VIDEO_KEY),
  claim_token: z.uuid(),
  size_bytes: z.number().int().positive().max(MAX_VIDEO_UPLOAD_BYTES),
  convert: z.boolean(),
});
const liveClaim = z
  .strictObject({
    object_key: z.string().regex(VIDEO_KEY),
    duration_ms: z.number().int().positive().nullable(),
  })
  .nullable();
const finished = z.strictObject({
  status: z.enum(["recorded", "removed", "released", "failed", "gave_up"]),
  object_key: z.string().regex(VIDEO_KEY),
});
const move = z.strictObject({
  object_id: z.uuid(),
  object_key: z.string().regex(VIDEO_KEY),
  move: z.enum(["withhold", "restore"]),
  light: z.boolean(),
  held: z.boolean(),
});
const moved = z.strictObject({ status: z.enum(["withheld", "restored", "failed"]) });
const coverRecorded = z.strictObject({
  status: z.enum(["recorded", "not_needed"]),
  posts: z.number().int().nonnegative().optional(),
});
/** A cover picture is a photo: at most 5 MB, within 1080 x 1080 (the container's frame). */
const MAX_COVER_BYTES = 5_242_880;
const MAX_COVER_SIDE = 1080;
const health = z.strictObject({
  waiting: z.number().int().nonnegative(),
  gave_up: z.number().int().nonnegative(),
});

export type VideoCopyJob = {
  objectId: string;
  claimToken: string;
  /** The original's size: the light copy must be smaller. */
  sizeBytes: number;
  /** The upload broke the keep rule (or is a MOV): it is converted too. */
  convert: boolean;
};
/** 'busy': try later (the container or the app could not run the copy); no try is used. */
export type VideoCopyOutcome = "done" | "busy" | "failed";
/** Which file the container reads: the upload as it came, or the file posts play. */
export type VideoCopySource = "original" | "played";

/** Videos moved a run (each up to two files of at most 50 MB, read into memory one at a time). */
const WITHHELD_VIDEO_MOVES_PER_RUN = 2;

/**
 * Purges these keys from the edge cache (when set up). A failure is only
 * logged, unless `required`: then it throws, so the attempt fails and a
 * later one purges again.
 */
async function purgeKeys(keys: string[], environment: NodeJS.ProcessEnv, required = false) {
  const purge = cloudflareEdgePurge(environment);
  if (!purge) return;
  try {
    await purge.purge(keys, AbortSignal.timeout(PURGE_TIMEOUT_MS));
  } catch (error) {
    if (required) throw error;
    log.warn("Video copy edge purge failed; the cached answer expires on its own", {
      keys: keys.length,
    });
  }
}

/** Claims up to `limit` videos that have no copies yet (newest first). */
export async function claimVideoCopyJobs(
  service: FoundationServiceApi,
  limit: number
): Promise<VideoCopyJob[]> {
  const claimed = await service.rpc("claim_video_copy_jobs", { p_limit: limit });
  if (claimed.error) throw new Error("Video copy jobs could not be claimed");
  const rows = z.array(claimedJob).max(limit).parse(claimed.data);
  return rows.map((row) => ({
    objectId: row.object_id,
    claimToken: row.claim_token,
    sizeBytes: row.size_bytes,
    convert: row.convert,
  }));
}

/** The video's key and length while the claim is live, else null. */
async function liveVideo(service: FoundationServiceApi, objectId: string, claimToken: string) {
  const live = await service.rpc("video_copy_claim", {
    p_object_id: objectId,
    p_claim_token: claimToken,
  });
  if (live.error) throw new Error("Video copy claim could not be checked");
  return liveClaim.parse(live.data);
}

/**
 * The file the container reads, while the claim is live: 'original' is the
 * upload as it came (the private bucket for one that was held, else the
 * public file); 'played' is the file posts play (the converted one once it
 * replaced the original). Null when the claim is gone or the file is missing.
 */
export async function openVideoCopySource(
  service: FoundationServiceApi,
  claim: { objectId: string; claimToken: string; source: VideoCopySource },
  environment = process.env
) {
  const video = await liveVideo(service, claim.objectId, claim.claimToken);
  if (!video) return null;
  if (claim.source === "original") {
    const held = await getR2ObjectStream(privateBucket(environment), video.object_key);
    if (held) return held;
  }
  return getR2ObjectStream(publicBucket(environment), video.object_key);
}

/**
 * Why a copy cannot be stored, or null when it can: it must be an MP4 that
 * meets the keep rule (so every phone plays it) and lasts at least 95% of its
 * video (a conversion cut short by the size cap is never played), and a light
 * copy must have a short side of at most 540 pixels and be smaller than the
 * file it was made from.
 */
export function videoCopyProblem(
  copy: VideoCopy,
  bytes: Uint8Array,
  facts: VideoFileFacts | null,
  original: { bytes: number; durationMs: number | null }
): string | null {
  if (detectMimeFromMagicBytes(bytes) !== "video/mp4" || !facts) return "not_mp4";
  const rule = videoRuleProblem(facts, bytes.length);
  if (rule) return rule;
  if (original.durationMs && facts.seconds * 1000 < original.durationMs * MIN_LENGTH_SHARE)
    return "too_short";
  const originalBytes = original.bytes;
  if (copy === "light") {
    if (Math.min(facts.video.width, facts.video.height) > LIGHT_SHORT_SIDE) return "light_size";
    if (bytes.length >= originalBytes) return "not_smaller";
  }
  return null;
}

/** Where a copy is stored: the light copy beside the video, a converted file in its place. */
function storedKey(objectKey: string, copy: VideoCopy) {
  return copy === "hd" ? objectKey : lightCopyKey(objectKey);
}

/**
 * Checks and stores one copy, only while the claim is live (the token is
 * current and the video is still ready). A copy from an earlier attempt is
 * replaced; the converted file replaces the original at the video's own key.
 * The stored address is then purged from the edge cache, so an answer cached
 * before it existed goes. Returns null when stored, "claim_gone" when the
 * claim is not live, else the copy's problem. The key comes from the
 * database, never from the caller. `originalBytes` is the size of the file
 * the copy was made from.
 */
export async function storeVideoCopy(
  service: FoundationServiceApi,
  claim: { objectId: string; claimToken: string; copy: VideoCopy; originalBytes: number },
  bytes: Uint8Array,
  environment = process.env
): Promise<string | null> {
  const video = await liveVideo(service, claim.objectId, claim.claimToken);
  if (!video) return "claim_gone";
  const objectKey = video.object_key;
  const problem = videoCopyProblem(claim.copy, bytes, await readVideoBytesFacts(bytes), {
    bytes: claim.originalBytes,
    durationMs: video.duration_ms,
  });
  if (problem) {
    log.warn("Video copy refused", { copy: claim.copy, problem });
    return problem;
  }
  const key = storedKey(objectKey, claim.copy);
  await putR2Bytes(publicBucket(environment), key, bytes, {
    contentType: "video/mp4",
    cacheControl: MEDIA_CACHE_CONTROL,
  });
  // The converted file replaced the original at the video's own address: an
  // edge copy of the original must go, so a failed purge fails the attempt.
  await purgeKeys([key], environment, claim.copy === "hd");
  return null;
}

/**
 * Whether a post using the video still needs a server-made cover picture (it
 * has no photo, is not live and has no edit waiting), while the claim is live:
 * the database answers with the same rule it records the cover by
 * (api.video_cover_needed). "claim_gone" when the claim is not live.
 */
export async function videoCoverNeeded(
  service: FoundationServiceApi,
  claim: { objectId: string; claimToken: string }
): Promise<boolean | "claim_gone"> {
  const answer = await service.rpc("video_cover_needed", {
    p_object_id: claim.objectId,
    p_claim_token: claim.claimToken,
  });
  if (answer.error?.code === "PT409") return "claim_gone";
  if (answer.error) throw new Error("Video cover need could not be checked");
  return z.boolean().parse(answer.data);
}

/**
 * The cover picture the container made from a converted video (one JPEG
 * frame of the file posts play), for posts sent with only a video the phone
 * could not show: like YouTube or Instagram, the server makes the thumbnail
 * while it processes the video. Only when a post still needs it (asked
 * first, so nothing is stored or checked otherwise), it is stored in the
 * public bucket at a new photo key with its display copies (as an uploaded
 * photo), then recorded while the claim is live (api.record_video_cover),
 * which makes it the first photo of every post using the video that has
 * none. When the database answers that no post needs it any more, or that
 * the claim is gone, the stored files are deleted again; when the record call
 * itself fails they are kept (it may have been recorded and only its answer
 * lost: a rare unused file is better than a cover without its file). Returns
 * null when stored or not needed, "claim_gone", or the picture's problem; any
 * other failure throws, so the attempt fails like a failed conversion and a
 * post never stays without a photo once its video is converted.
 */
export async function storeVideoCover(
  service: FoundationServiceApi,
  claim: { objectId: string; claimToken: string },
  bytes: Uint8Array,
  environment = process.env
): Promise<string | null> {
  const needed = await videoCoverNeeded(service, claim);
  if (needed === "claim_gone") return needed;
  if (!needed) return null;
  const size = getImageDimensions(bytes);
  if (
    detectMimeFromMagicBytes(bytes) !== "image/jpeg" ||
    bytes.length > MAX_COVER_BYTES ||
    !size ||
    Math.max(size.width, size.height) > MAX_COVER_SIDE
  ) {
    log.warn("Video cover refused");
    return "not_jpeg";
  }
  const key = `media/${randomUUID()}`;
  const bucket = publicBucket(environment);
  const stored = [key, ...variantKeysFor(key, size.width)];
  await putR2Bytes(bucket, key, bytes, {
    contentType: "image/jpeg",
    cacheControl: MEDIA_CACHE_CONTROL,
  });
  const allowance = await openImagesAllowance();
  try {
    await storePhotoDisplayCopies(key, bytes, size.width, allowance, environment);
  } finally {
    await allowance.save();
  }
  const recorded = await service.rpc("record_video_cover", {
    p_object_id: claim.objectId,
    p_claim_token: claim.claimToken,
    p_cover_key: key,
    p_size: bytes.length,
    p_sha256: createHash("sha256").update(bytes).digest("hex"),
    p_width: size.width,
    p_height: size.height,
  });
  const gone = recorded.error?.code === "PT409";
  if (recorded.error && !gone) throw new Error("Video cover could not be recorded");
  if (gone || coverRecorded.parse(recorded.data).status === "not_needed") {
    await deleteManyFromR2(bucket, stored);
    return gone ? "claim_gone" : null;
  }
  return null;
}

/**
 * A video removed while it was copied: deletes its copies and, for an `hd`
 * job, the file at its own address too (this job may have stored the
 * converted or cleaned file there); purges them (media
 * clean-up deletes the rest with the video).
 */
async function removeCopies(objectKey: string, converted: boolean, environment: NodeJS.ProcessEnv) {
  const keys = [...videoCopyKeys(objectKey), ...(converted ? [objectKey] : [])];
  await deleteManyFromR2(publicBucket(environment), keys);
  await purgeKeys(keys, environment);
}

/**
 * Ends a claim: 'done' records the copies stored; 'busy' (try later) gives
 * the attempt back (at most 12 times a video, then it counts as failed);
 * 'failed' frees the video for a later run. `hd` says the job may have
 * stored a file at the video's key (a converted file, or the cleaned copy of
 * a kept upload, without the phone's metadata), so the database records no
 * separate converted file, and once recorded a held original is deleted from
 * the private bucket. When the video was removed
 * meanwhile, its copies (and, for a conversion, the file at its own address)
 * are deleted and purged by the key the database answers. A failed attempt
 * deletes nothing: a later one replaces what it stored, and media clean-up
 * deletes it with the video; recorded copies (of an earlier run) keep
 * playing. Giving up raises the alert (the only place that logs it).
 */
export async function finishVideoCopies(
  service: FoundationServiceApi,
  job: {
    objectId: string;
    claimToken: string;
    light: boolean;
    hd: boolean;
    outcome: VideoCopyOutcome;
  },
  environment = process.env
) {
  const recorded = await service.rpc("record_video_copies", {
    p_object_id: job.objectId,
    p_claim_token: job.claimToken,
    p_light: job.outcome === "done" && job.light,
    p_converted: false,
    p_outcome: job.outcome,
  });
  if (recorded.error) throw new Error("Video copies could not be recorded");
  const result = finished.parse(recorded.data);
  if (result.status === "gave_up")
    log.error(`ALERT video copies gave up after 3 attempts; recovery: ${REQUEUE}`, {
      alert: "video_copies_gave_up",
      objectId: job.objectId,
    });
  if (result.status === "recorded" && job.outcome === "done" && job.hd) {
    // Best effort: a held original left behind stays private and goes with
    // its video at media clean-up (src/lib/foundation/retention-jobs.ts).
    try {
      await deleteFromR2(privateBucket(environment), result.object_key);
    } catch {
      log.warn("Converted video's original not deleted; media clean-up deletes it with the video");
    }
  }
  if (result.status === "removed") await removeCopies(result.object_key, job.hd, environment);
  return result.status;
}

/**
 * Logs an alert (picked up by Workers Logs alerts) when posted videos are
 * still without copies an hour after upload, or gave up after their last
 * try. Called by the copies job once an hour; never fails the job.
 */
export async function checkVideoCopiesHealth(service: FoundationServiceApi) {
  try {
    const answered = await service.rpc("video_copies_health", {});
    if (answered.error) throw new Error("Video copies health could not be read");
    const counts = health.parse(answered.data);
    if (counts.waiting > 0 || counts.gave_up > 0)
      log.error(`ALERT posted videos without copies; recovery: ${REQUEUE}`, {
        alert: "video_copies_behind",
        ...counts,
      });
    return counts;
  } catch {
    log.warn("Video copies health not checked");
    return null;
  }
}

/** Copies `key` from one bucket to the other (when it is there), then deletes it from the first. */
async function moveFile(key: string, from: string, to: string, cacheControl: string) {
  // Missing: moved by an earlier attempt that stopped before it was recorded.
  const file = await getR2ObjectBytes(from, key);
  if (!file) return;
  await putR2Bytes(to, key, file.bytes, {
    contentType: file.contentType ?? "video/mp4",
    cacheControl,
  });
  await deleteFromR2(from, key);
}

/**
 * Taken-down videos (update 20261202091521_video_copies_simplify.sql): like
 * YouTube or Facebook, a video whose post is under an active content hold is
 * no longer public but kept for the appeal, and public again when the hold is
 * released. For each video the database names (at most
 * WITHHELD_VIDEO_MOVES_PER_RUN a run), its files move to the other bucket at
 * the same keys: copied first, then deleted, so nothing is lost if a step
 * fails. The moved addresses are then purged from the edge cache by name, both
 * ways (a cached video after a withhold, a cached "not found" after a
 * restore); a failed purge fails the move. A held video's own key is never
 * moved: its original is private until converted and nothing of it is
 * public. The move is then recorded; a failed move is tried again after 30
 * minutes, and one never recorded once its lease ends, whichever way the hold
 * then says (moving again is harmless). Returns how many videos moved. Photos
 * are not moved.
 */
export async function moveWithheldVideos(service: FoundationServiceApi, environment = process.env) {
  const claimed = await service.rpc("claim_withheld_video_moves", {
    p_limit: WITHHELD_VIDEO_MOVES_PER_RUN,
  });
  if (claimed.error) throw new Error("Withheld video moves could not be claimed");
  const jobs = z.array(move).max(WITHHELD_VIDEO_MOVES_PER_RUN).parse(claimed.data);
  let count = 0;
  for (const job of jobs) {
    const keys = [
      ...(job.held ? [] : [job.object_key]),
      ...(job.light ? [lightCopyKey(job.object_key)] : []),
    ];
    const withhold = job.move === "withhold";
    const [from, to] = withhold
      ? [publicBucket(environment), privateBucket(environment)]
      : [privateBucket(environment), publicBucket(environment)];
    let done = false;
    try {
      for (const key of keys)
        await moveFile(key, from, to, withhold ? "private, no-store" : MEDIA_CACHE_CONTROL);
      if (keys.length > 0) await purgeKeys(keys, environment, true);
      done = true;
    } catch {
      log.warn("Withheld video not moved; the next run tries again", { move: job.move });
    }
    const recorded = await service.rpc("record_withheld_video_move", {
      p_object_id: job.object_id,
      p_move: job.move,
      p_moved: done,
    });
    if (recorded.error) throw new Error("Withheld video move could not be recorded");
    if (moved.parse(recorded.data).status !== "failed") count++;
  }
  return count;
}
