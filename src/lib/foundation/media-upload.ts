import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationServiceApi } from "./service-api";
import { getR2ObjectSize, putImmutableR2Bytes, type uploadToR2 } from "../services/storage";
import { privateBucket, publicBucket } from "../services/bucket-names";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { scanForMalware } from "../utils/malware-scan";
import {
  ImageReencodeError,
  isReencodableImageType,
  reencodeImage,
  type ReencodableImageType,
} from "../utils/image-reencode";
import { getImageDimensions } from "../utils/image-dimensions";
import { scrubVideoLocationMetadata } from "../utils/isobmff-metadata";
import {
  createPhotoVariants,
  photoVariantsEnabled,
  variantKeysFor,
  variantWidthsFor,
} from "../media/photo-variants";
import { MEDIA_CACHE_CONTROL } from "../media/upload-policy";
import { openImagesAllowance, type ImagesAllowance } from "../media/images-allowance";
import { createLogger } from "../utils/logger";
import {
  MAX_VIDEO_SECONDS,
  readVideoBytesFacts,
  UNREADABLE_VIDEO_LENGTH_MESSAGE,
  videoLengthProblem,
} from "../media/video-length";
import {
  VIDEO_RULE_MESSAGE,
  videoRuleProblem,
  videoUploadFacts,
  type VideoReport,
} from "../media/video-rule";

const log = createLogger("FoundationMediaUpload");

const intent = z.strictObject({
  object_id: z.uuid(),
  object_key: z.string().regex(/^media\/[0-9a-f-]{36}$/),
  max_bytes: z.number().int().positive(),
  state: z.enum(["intent", "ready"]),
  kind: z.enum(["image", "video"]),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sha256: z.string().nullable(),
  size_bytes: z.number().int().positive().nullable(),
  mime: z.string().nullable(),
});
const finalized = z.strictObject({ object_id: z.uuid(), state: z.enum(["ready", "rejected"]) });
export const foundationUploadedMediaSchema = z.strictObject({
  object_id: z.uuid(),
  url: z.string().url(),
  kind: z.enum(["image", "video"]),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});
export type FoundationUploadedMedia = z.infer<typeof foundationUploadedMediaSchema>;
/** `images_allowance_exhausted`: photos cannot be re-encoded until the next
 * month (Cloudflare Images error 9422); routes tell the member so.
 * `video_length`: the video is longer than any post allows, or its length
 * cannot be read from the file (roadmap M4.4); `video_format`: a video that is
 * not MP4, or an MP4 outside the keep rule (src/lib/media/video-rule.ts).
 * `detail` holds the message the member sees. */
export type FoundationMediaRefusal =
  "images_allowance_exhausted" | "video_length" | "video_format" | "storage_full";
/** Stored videos are MP4 (H.264/AAC); the posting forms convert others first. */
const VIDEO_FORMAT_MESSAGE = "Videos are stored as MP4; please export it as MP4 and try again";
export class FoundationMediaError extends Error {
  override name = "FoundationMediaError";
  constructor(
    readonly status: 400 | 403 | 409 | 429 | 503,
    readonly reason?: FoundationMediaRefusal,
    readonly detail?: string
  ) {
    super("Media upload could not be completed");
  }
}
/** What a member is told when photo processing has run out for the month. */
export const IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE =
  "Photo uploads are paused for now. Please try again later.";
/** What a member is told when storing the file ran out of time. */
const STORAGE_TIMEOUT_MESSAGE = "The upload took too long. Try again on a stronger connection.";
/** What a member is told when their package's storage is full (begin_media_upload). */
const STORAGE_FULL_MESSAGE =
  "Your storage allowance is full. Delete posts or drafts you no longer need, then try again.";
function refused(error: { code?: string; message?: string }) {
  if (error.code === "PT409" && /storage for your package is full/.test(error.message ?? ""))
    throw new FoundationMediaError(409, "storage_full", STORAGE_FULL_MESSAGE);
  throw new FoundationMediaError(
    error.code === "42501"
      ? 403
      : error.code === "PT409"
        ? 409
        : error.code === "PT429"
          ? 429
          : error.code === "22023"
            ? 400
            : 503
  );
}
/** A length in seconds as the database stores it: whole milliseconds, at least 1. */
function videoDurationMs(seconds: number): number {
  return Math.max(1, Math.floor(seconds * 1000));
}
function arrayBuffer(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Re-encode an uploaded photo (metadata stripping; never skipped). When the
 * monthly Cloudflare Images allowance is used up the upload is refused with a
 * clear reason and an operations alert in the logs; nothing is stored.
 */
async function reencodeUploadedPhoto(
  bytes: Uint8Array,
  mime: ReencodableImageType,
  allowance: ImagesAllowance
) {
  try {
    return await reencodeImage(bytes, mime);
  } catch (error) {
    if (error instanceof ImageReencodeError && error.code === "exhausted") {
      log.error("ALERT Cloudflare Images monthly allowance used up: photo uploads refused", {
        alert: "images_allowance_exhausted",
      });
      await allowance.markUsedUp();
      throw new FoundationMediaError(503, "images_allowance_exhausted");
    }
    throw error;
  }
}

/**
 * Whether any of a photo's copies is missing, so a retried upload does not
 * make them again. When storage cannot say, no copies are made (the media
 * route serves the original).
 */
async function copiesMissing(bucket: string, keys: string[]): Promise<boolean> {
  try {
    const sizes = await Promise.all(keys.map((key) => getR2ObjectSize(bucket, key)));
    return sizes.some((size) => size === null);
  } catch {
    log.warn("Photo display copies not checked; none made");
    return false;
  }
}

/**
 * Stores the WebP display copies of a stored photo beside it
 * (src/lib/media/photo-variants.ts). Best effort: the upload never fails
 * because of a copy, and the media route serves the original when one is
 * missing. Media cleanup deletes the copies with the original
 * (src/lib/foundation/retention-jobs.ts).
 */
async function storePhotoVariants(
  bucket: string,
  objectKey: string,
  bytes: Uint8Array,
  width: number,
  originalMime: string | undefined,
  write: typeof uploadToR2 | undefined
): Promise<void> {
  try {
    const variants = await createPhotoVariants(objectKey, bytes, width, originalMime);
    const stored = await Promise.allSettled(
      variants.map((variant) =>
        write
          ? write({
              bucket,
              key: variant.key,
              file: new Blob([arrayBuffer(variant.bytes)], { type: "image/webp" }),
              contentType: "image/webp",
            })
          : putImmutableR2Bytes(
              bucket,
              variant.key,
              Buffer.from(variant.bytes.buffer, variant.bytes.byteOffset, variant.bytes.byteLength),
              { contentType: "image/webp", cacheControl: MEDIA_CACHE_CONTROL }
            )
      )
    );
    const saved = stored.filter((result) => result.status === "fulfilled").length;
    const wanted = variantWidthsFor(width, originalMime).length;
    if (saved < wanted) log.warn("Some photo display copies were not stored", { saved, wanted });
  } catch {
    log.warn("Photo display copies were not stored", { saved: 0 });
  }
}

/**
 * Stores the display copies of a photo already stored in the public bucket
 * (also the cover picture the video copies job makes,
 * src/lib/foundation/video-copy-jobs.ts). Copies stop at the monthly copy
 * budget, leaving the Images allowance for the re-encodes, and copies already
 * stored (a retry) are not made again. Best effort, like storePhotoVariants.
 */
export async function storePhotoDisplayCopies(
  objectKey: string,
  bytes: Uint8Array,
  width: number,
  allowance: ImagesAllowance,
  environment = process.env,
  write?: typeof uploadToR2,
  skipExistsCheck = false
): Promise<void> {
  const originalMime = detectMimeFromMagicBytes(bytes) ?? undefined;
  const copyKeys = variantKeysFor(objectKey, width, originalMime);
  const bucket = publicBucket(environment);
  if (
    copyKeys.length &&
    photoVariantsEnabled(environment) &&
    (await allowance.allowsCopies(copyKeys.length)) &&
    (skipExistsCheck || (await copiesMissing(bucket, copyKeys)))
  ) {
    allowance.add(copyKeys.length);
    await storePhotoVariants(bucket, objectKey, bytes, width, originalMime, write);
  }
}

/**
 * A file to store: a form's File, or a video read straight from the request
 * body (its bytes are then the only copy the server holds).
 */
export type UploadFile = File | { type: string; size: number; bytes: Uint8Array };

/** Bytes are inspected before reserving storage. The caller-bound reservation
 * authorizes quota/ownership; only the service role may attest the stored bytes.
 * Every uncertain write remains in the DB journal for bounded cleanup. Images
 * transformations made for a photo are counted with one write at the end. */
export async function uploadFoundationMedia(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  file: UploadFile,
  write: typeof uploadToR2 | undefined = undefined,
  environment = process.env,
  /** How the posting form prepared the video, as it says (stored with the facts). */
  videoReport?: VideoReport,
  /** Optional request-scoped Images allowance shared across multi-photo batches
   * so KV is written once per request instead of per photo. */
  sharedAllowance?: ImagesAllowance
): Promise<FoundationUploadedMedia> {
  const usage: { allowance?: ImagesAllowance } = { allowance: sharedAllowance };
  try {
    return await uploadCheckedMedia(api, service, file, write, environment, usage, videoReport);
  } finally {
    if (!sharedAllowance) {
      await usage.allowance?.save();
    }
  }
}

async function uploadCheckedMedia(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  file: UploadFile,
  write: typeof uploadToR2 | undefined,
  environment: NodeJS.ProcessEnv,
  usage: { allowance?: ImagesAllowance },
  videoReport: VideoReport | undefined
): Promise<FoundationUploadedMedia> {
  // The keep rule (src/lib/media/video-rule.ts). VIDEO_UPLOAD_RULE=convert
  // keeps a video that breaks it private and the video copies job converts it
  // after upload (src/lib/media/video-copies.ts); "log" does the same;
  // "enforce" (or unset) refuses it.
  const rule = environment.VIDEO_UPLOAD_RULE;
  const enforce = rule !== "log" && rule !== "convert";
  // Stored videos are MP4 (M4.4): the site converts WebM and MOV on the phone
  // first, and browser-made WebM often has no readable length. A MOV the
  // phone could not convert is converted by the server (never under enforce).
  const mov = file.type === "video/quicktime";
  if (file.type === "video/webm" || (mov && enforce))
    throw new FoundationMediaError(400, "video_format", VIDEO_FORMAT_MESSAGE);
  const kind = isReencodableImageType(file.type)
    ? "image"
    : file.type === "video/mp4" || mov
      ? "video"
      : null;
  const maximum = kind === "image" ? 5242880 : 52428800;
  if (!kind || !file.size || file.size > maximum) throw new FoundationMediaError(400);
  let bytes = file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : file.bytes;
  if (
    detectMimeFromMagicBytes(bytes) !== file.type ||
    !scanForMalware(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), file.type).safe
  )
    throw new FoundationMediaError(400);
  // A video's length in whole milliseconds and its facts; its upload completes with both.
  let videoMs = 0;
  let videoFacts: (ReturnType<typeof videoUploadFacts> & { held?: true }) | null = null;
  // A video the copies job must convert is stored in the private bucket until
  // it has: its tracks may hold what the location scrub cannot clean (an
  // action camera's GPS track, timed metadata, extra audio or subtitles), and
  // the job stores the converted MP4 at the video's public address.
  let held = false;
  if (kind === "video") {
    // Every video on the platform is at most 2 minutes (whole seconds, so the
    // phone's rounding passes). The event limit (1 minute) needs the post's
    // kind, which this upload does not carry (a file may be reused by any of
    // the member's posts): the database stores the length read here and
    // checks each post kind's limit at submit.
    const facts = await readVideoBytesFacts(bytes);
    const seconds = facts?.seconds ?? null;
    const problem = videoLengthProblem(seconds, MAX_VIDEO_SECONDS);
    if (problem) {
      log.info("Video refused at upload", {
        reason: problem === UNREADABLE_VIDEO_LENGTH_MESSAGE ? "length_unreadable" : "too_long",
      });
      throw new FoundationMediaError(400, "video_length", problem);
    }
    // videoLengthProblem refuses an unreadable length, so the facts exist.
    videoMs = videoDurationMs(facts!.seconds);
    // The rule it broke is recorded: the copies job converts every video
    // whose facts name a problem (a MOV always has one).
    const broken = videoRuleProblem(facts!, bytes.length);
    // A video the phone could not show or prepare (its report says held) is
    // converted too: the copies job also makes its post's cover picture.
    const ruleProblem =
      broken ?? (mov ? "container" : null) ?? (videoReport?.held ? "playback" : null);
    held = ruleProblem !== null;
    // 'held' tells the database the file is in the private bucket: its post
    // is not approved before the conversion (update 20261201160000).
    videoFacts = {
      ...videoUploadFacts(facts!, ruleProblem, videoReport),
      ...(held ? { held: true as const } : {}),
    };
    log.info("Video upload rule", {
      result: broken ?? "pass",
      mode: enforce ? "enforce" : rule,
      ...videoFacts,
      bitrate: Math.round((bytes.length * 8) / facts!.seconds),
    });
    if (broken && enforce) throw new FoundationMediaError(400, "video_format", VIDEO_RULE_MESSAGE);
  }
  if (isReencodableImageType(file.type)) {
    usage.allowance ??= await openImagesAllowance();
    bytes = new Uint8Array(await reencodeUploadedPhoto(bytes, file.type, usage.allowance));
    usage.allowance.add(1);
  } else {
    try {
      scrubVideoLocationMetadata(bytes);
    } catch {
      // A file the location scrub cannot read (a damaged or hand-made MP4,
      // which log and convert modes let past the rule) is told what to do.
      throw new FoundationMediaError(400, "video_format", VIDEO_RULE_MESSAGE);
    }
  }
  const dimensions = kind === "image" ? getImageDimensions(bytes) : null;
  if (
    bytes.length > maximum ||
    (kind === "image" && (!dimensions || dimensions.width > 20000 || dimensions.height > 20000))
  )
    throw new FoundationMediaError(400);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const started = await api.rpc("reserve_frontend_media_upload", {
    p_kind: kind,
    p_bytes: bytes.length,
    p_digest: digest,
  });
  if (started.error) refused(started.error);
  const reserved = intent.parse(started.data);
  if (reserved.max_bytes < bytes.length || reserved.kind !== kind)
    throw new FoundationMediaError(503);
  const publicUrl = `${(environment.NEXT_PUBLIC_MEDIA_URL || environment.R2_PUBLIC_URL || "https://media.verifymzansi.com").replace(/\/$/, "")}/${reserved.object_key}`;
  if (reserved.state === "ready") {
    if (
      reserved.sha256 !== digest ||
      reserved.size_bytes !== bytes.length ||
      reserved.mime !== file.type ||
      reserved.width !== (dimensions?.width ?? null) ||
      reserved.height !== (dimensions?.height ?? null)
    )
      throw new FoundationMediaError(409);
    return foundationUploadedMediaSchema.parse({
      object_id: reserved.object_id,
      url: publicUrl,
      kind,
      width: reserved.width,
      height: reserved.height,
    });
  }
  let stored: Awaited<ReturnType<typeof uploadToR2>>;
  let isBrandNew = false;
  // A held video goes to the private bucket under its own key; its public
  // address answers once the copies job has stored the converted file there.
  const targetBucket = held ? privateBucket(environment) : publicBucket(environment);
  try {
    if (write)
      stored = {
        ...(await write({
          bucket: targetBucket,
          key: reserved.object_key,
          file: new Blob([arrayBuffer(bytes)], { type: file.type }),
          contentType: file.type,
        })),
        ...(held ? { url: publicUrl } : {}),
      };
    else {
      const sent = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const actual = await putImmutableR2Bytes(targetBucket, reserved.object_key, sent, {
        contentType: file.type,
        cacheControl: held ? "private, no-store" : MEDIA_CACHE_CONTROL,
        expectedSha256: digest,
      });
      // The bytes just sent are already hashed; an earlier winner verified via
      // streaming SHA-256 shares the same backing buffer view without copying.
      isBrandNew = actual === sent;
      const sameBackingBytes =
        actual.buffer === sent.buffer &&
        actual.byteOffset === sent.byteOffset &&
        actual.byteLength === sent.byteLength;
      if (
        !isBrandNew &&
        !sameBackingBytes &&
        (actual.length !== bytes.length ||
          createHash("sha256").update(actual).digest("hex") !== digest)
      )
        throw new FoundationMediaError(409);
      stored = { key: reserved.object_key, url: publicUrl };
    }
  } catch (error) {
    // A lost transfer reply can follow a stored object. Keep the digest-bound
    // intent so the explicit retry resolves the immutable winner safely.
    const name = (error as { name?: string } | null)?.name;
    throw new FoundationMediaError(
      503,
      undefined,
      name === "TimeoutError" || name === "AbortError" ? STORAGE_TIMEOUT_MESSAGE : undefined
    );
  }
  // Before completion, so a photo is never shown before its copies exist.
  // An unfinished upload's copies are deleted with it by media cleanup.
  if (dimensions && usage.allowance)
    await storePhotoDisplayCopies(
      reserved.object_key,
      bytes,
      dimensions.width,
      usage.allowance,
      environment,
      write,
      isBrandNew
    );
  // Videos complete with the length read above (the database checks each
  // post kind's limit at submit); pictures with their dimensions.
  const completed =
    kind === "video"
      ? await service.rpc("complete_frontend_video_upload", {
          p_object_id: reserved.object_id,
          p_size: bytes.length,
          p_sha256: digest,
          p_mime: file.type,
          p_duration_ms: videoMs,
          p_facts: videoFacts,
        })
      : await service.rpc("complete_frontend_media_upload", {
          p_object_id: reserved.object_id,
          p_size: bytes.length,
          p_sha256: digest,
          p_mime: file.type,
          ...(dimensions ? { p_width: dimensions.width, p_height: dimensions.height } : {}),
        });
  if (completed.error) refused(completed.error);
  const result = finalized.parse(completed.data);
  if (
    result.object_id !== reserved.object_id ||
    result.state !== "ready" ||
    stored.key !== reserved.object_key
  )
    throw new FoundationMediaError(503);
  return foundationUploadedMediaSchema.parse({
    object_id: result.object_id,
    url: stored.url,
    kind,
    width: dimensions?.width ?? null,
    height: dimensions?.height ?? null,
  });
}
