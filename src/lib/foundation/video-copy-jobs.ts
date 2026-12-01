import "server-only";

import { z } from "zod";
import type { FoundationServiceApi } from "./service-api";
import { cloudflareEdgePurge } from "./retention-jobs";
import { deleteManyFromR2, putImmutableR2Bytes } from "../services/storage";
import { MEDIA_CACHE_CONTROL, MAX_VIDEO_UPLOAD_BYTES } from "../media/upload-policy";
import { videoCopyKey, videoCopyKeys, type VideoCopy } from "../media/video-copies";
import { readVideoBytesFacts, type VideoFileFacts } from "../media/video-length";
import { videoRuleProblem } from "../media/video-rule";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { createLogger } from "../utils/logger";

/**
 * The app's side of the video copies job (video plan, phase 3). The video
 * copies Worker (workers/video-copies.ts) asks for a job, has its container
 * make the copies with FFmpeg and sends each one here; the app checks the
 * claim is still live, checks and stores the copy, and ends the claim in the
 * database (update 20261201090000_video_light_copies.sql). The Worker holds
 * no database or storage credentials.
 */
const log = createLogger("VideoCopyJobs");

/** Videos a run claims: one, so a run stays well inside its time limit. */
export const VIDEO_COPY_JOBS_PER_RUN = 1;
/** The light copy's short side (it is never larger than its original's). */
const LIGHT_SHORT_SIDE = 540;
/** A copy must last at least this share of its video (a size cap can cut one short). */
const MIN_LENGTH_SHARE = 0.95;
const VIDEO_KEY = /^media\/[0-9a-f-]{36}$/;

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

export type VideoCopyJob = {
  objectId: string;
  claimToken: string;
  /** The original's size: the light copy must be smaller. */
  sizeBytes: number;
  /** The upload broke the keep rule: the HD file is converted too. */
  convert: boolean;
  /** Where the container reads the original from (the public media host). */
  sourceUrl: string;
};
export type VideoCopyOutcome = "done" | "busy" | "failed";

function mediaBase(environment: NodeJS.ProcessEnv) {
  return (
    environment.NEXT_PUBLIC_MEDIA_URL ||
    environment.R2_PUBLIC_URL ||
    "https://media.verifymzansi.com"
  ).replace(/\/+$/, "");
}

function bucketOf(environment: NodeJS.ProcessEnv) {
  return environment.R2_PUBLIC_BUCKET || "verifymzansi-public";
}

/** Claims up to `limit` videos that have no copies yet (newest first). */
export async function claimVideoCopyJobs(
  service: FoundationServiceApi,
  limit: number,
  environment = process.env
): Promise<VideoCopyJob[]> {
  const claimed = await service.rpc("claim_video_copy_jobs", { p_limit: limit });
  if (claimed.error) throw new Error("Video copy jobs could not be claimed");
  const rows = z.array(claimedJob).max(limit).parse(claimed.data);
  return rows.map((row) => ({
    objectId: row.object_id,
    claimToken: row.claim_token,
    sizeBytes: row.size_bytes,
    convert: row.convert,
    sourceUrl: `${mediaBase(environment)}/${row.object_key}`,
  }));
}

/**
 * Why a copy cannot be stored, or null when it can: it must be an MP4 that
 * meets the keep rule (so every phone plays it) and lasts at least 95% of its
 * video (a conversion cut short by the size cap is never played), and a light
 * copy must have a short side of at most 540 pixels and be smaller than its
 * original.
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

/**
 * Checks and stores one copy beside its video, only while the claim is live
 * (the token is current and the video is still ready). Returns null when
 * stored, "claim_gone" when the claim is not live, else the copy's problem.
 * The key comes from the database, never from the caller.
 */
export async function storeVideoCopy(
  service: FoundationServiceApi,
  claim: { objectId: string; claimToken: string; copy: VideoCopy; originalBytes: number },
  bytes: Uint8Array,
  environment = process.env
): Promise<string | null> {
  const live = await service.rpc("video_copy_claim", {
    p_object_id: claim.objectId,
    p_claim_token: claim.claimToken,
  });
  if (live.error) throw new Error("Video copy claim could not be checked");
  const video = liveClaim.parse(live.data);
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
  await putImmutableR2Bytes(
    bucketOf(environment),
    videoCopyKey(objectKey, claim.copy),
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    { contentType: "video/mp4", cacheControl: MEDIA_CACHE_CONTROL }
  );
  return null;
}

/** Deletes a video's copies and purges them from the edge cache (when set up). */
async function removeCopies(objectKey: string, environment: NodeJS.ProcessEnv) {
  const keys = videoCopyKeys(objectKey);
  await deleteManyFromR2(bucketOf(environment), keys);
  const purge = cloudflareEdgePurge(environment);
  if (purge) await purge.purge(keys, AbortSignal.timeout(15_000));
}

/**
 * Ends a claim: 'done' records the copies stored; 'busy' gives the attempt
 * back; 'failed' frees the video for the next run. When the video was removed
 * meanwhile, or a failed video gets no more tries, its copies are deleted and
 * purged by the key the database answers; giving up raises an alert.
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
    p_converted: job.outcome === "done" && job.hd,
    p_outcome: job.outcome,
  });
  if (recorded.error) throw new Error("Video copies could not be recorded");
  const result = finished.parse(recorded.data);
  if (result.status === "gave_up")
    log.error("ALERT video copies gave up after 3 attempts; the video plays its original", {
      alert: "video_copies_gave_up",
      objectId: job.objectId,
    });
  if (result.status === "removed" || result.status === "failed" || result.status === "gave_up")
    await removeCopies(result.object_key, environment);
  return result.status;
}
