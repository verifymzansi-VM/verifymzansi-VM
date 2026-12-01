import "server-only";

import { z } from "zod";
import type { FoundationServiceApi } from "./service-api";
import { deleteManyFromR2, putImmutableR2Bytes } from "../services/storage";
import { MEDIA_CACHE_CONTROL, MAX_VIDEO_UPLOAD_BYTES } from "../media/upload-policy";
import { videoCopyKey, videoCopyKeys, type VideoCopy } from "../media/video-copies";
import { readVideoBytesFacts, type VideoFileFacts } from "../media/video-length";
import { videoRuleProblem } from "../media/video-rule";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { createLogger } from "../utils/logger";

/**
 * The app's side of the video copies job (video plan, phase 3). The video
 * copies Worker (workers/video-copies.ts) asks for jobs, has its container
 * make the copies with FFmpeg and sends each one here; the app checks and
 * stores it, then records it in the database
 * (update 20261201090000_video_light_copies.sql). The Worker holds no
 * database or storage credentials.
 */
const log = createLogger("VideoCopyJobs");

/** Videos a run claims: one per container instance (at most 2 run at once). */
export const VIDEO_COPY_JOBS_PER_RUN = 2;
/** The light copy's short side (it is never larger than its original's). */
const LIGHT_SHORT_SIDE = 540;

const claimedJob = z.strictObject({
  object_id: z.uuid(),
  object_key: z.string().regex(/^media\/[0-9a-f-]{36}$/),
  claim_token: z.uuid(),
  size_bytes: z.number().int().positive().max(MAX_VIDEO_UPLOAD_BYTES),
  convert: z.boolean(),
});

export type VideoCopyJob = {
  objectId: string;
  objectKey: string;
  claimToken: string;
  /** The original's size: the light copy must be smaller. */
  sizeBytes: number;
  /** The upload broke the keep rule: the HD file is converted too. */
  convert: boolean;
  /** Where the container reads the original from (the public media host). */
  sourceUrl: string;
};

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
    objectKey: row.object_key,
    claimToken: row.claim_token,
    sizeBytes: row.size_bytes,
    convert: row.convert,
    sourceUrl: `${mediaBase(environment)}/${row.object_key}`,
  }));
}

/**
 * Why a copy cannot be stored, or null when it can: it must be an MP4 that
 * meets the keep rule (so every phone plays it), and a light copy must have a
 * short side of at most 540 pixels and be smaller than its original.
 */
export function videoCopyProblem(
  copy: VideoCopy,
  bytes: Uint8Array,
  facts: VideoFileFacts | null,
  originalBytes: number
): string | null {
  if (detectMimeFromMagicBytes(bytes) !== "video/mp4" || !facts) return "not_mp4";
  const rule = videoRuleProblem(facts, bytes.length);
  if (rule) return rule;
  if (copy === "light") {
    if (Math.min(facts.video.width, facts.video.height) > LIGHT_SHORT_SIDE) return "light_size";
    if (bytes.length >= originalBytes) return "not_smaller";
  }
  return null;
}

/**
 * Checks and stores one copy beside its video. Returns the problem when the
 * copy is refused (nothing is stored), else null.
 */
export async function storeVideoCopy(
  objectKey: string,
  copy: VideoCopy,
  bytes: Uint8Array,
  originalBytes: number,
  environment = process.env
): Promise<string | null> {
  const problem = videoCopyProblem(copy, bytes, await readVideoBytesFacts(bytes), originalBytes);
  if (problem) {
    log.warn("Video copy refused", { copy, problem });
    return problem;
  }
  await putImmutableR2Bytes(
    bucketOf(environment),
    videoCopyKey(objectKey, copy),
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    { contentType: "video/mp4", cacheControl: MEDIA_CACHE_CONTROL }
  );
  return null;
}

/**
 * Records the copies stored for a claimed video. When the video was removed
 * while it was copied, the copies just stored are deleted again.
 */
export async function finishVideoCopies(
  service: FoundationServiceApi,
  job: { objectId: string; objectKey: string; claimToken: string; light: boolean; hd: boolean },
  environment = process.env
): Promise<"recorded" | "removed"> {
  const recorded = await service.rpc("record_video_copies", {
    p_object_id: job.objectId,
    p_claim_token: job.claimToken,
    p_light: job.light,
    p_converted: job.hd,
  });
  if (recorded.error) throw new Error("Video copies could not be recorded");
  if (recorded.data === true) return "recorded";
  await deleteManyFromR2(bucketOf(environment), videoCopyKeys(job.objectKey));
  return "removed";
}
