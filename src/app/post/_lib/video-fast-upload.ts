import {
  prepareVideoUpload,
  VideoTranscodeError,
  type PreparedVideo,
} from "@/lib/media/compress-before-upload";
import { MAX_VIDEO_ORIGINAL_BYTES } from "@/lib/media/upload-policy";
import { extractVideoFrame } from "@/lib/media/video-frame";
import { needsServerCover } from "@/lib/media/video-decode-client";
import { VIDEO_COVER_NEEDED } from "@/lib/forms/video-cover-photo";
import type { VideoReport } from "@/lib/media/video-rule";
import { MAX_VIDEO_SECONDS, videoLengthProblem } from "@/lib/media/video-length";
import { readVideoLengthSeconds } from "@/lib/media/video-length-client";
import { normalizeSelectedFile } from "@/lib/utils/media-upload";
import { createLogger } from "@/lib/utils/logger";
import type { UploadArea } from "@/types/enums";

const log = createLogger("VideoFastUpload");

const preparedVideoUploads = new WeakMap<File, Promise<PreparedVideo>>();
const transcodeReleases = new WeakMap<File, () => void>();
const uploadedVideos = new WeakMap<
  File,
  Map<string, { promise: Promise<string>; expires: number }>
>();
/**
 * Conversion progress of each video still being prepared, so a submit that
 * starts after the pick-time preparation can show it. An entry lives only
 * while its preparation runs and is removed when it settles.
 */
type PreparationListener = (percent: number, secondsLeft: number | null) => void;
const preparationProgress = new Map<
  File,
  {
    /** The bar: never goes back, also when a fallback encoder takes over. */
    percent: number;
    /** The current encoder's own percent, which the estimate is paced by. */
    attempt: number;
    /** Where the bar was when the current encoder started. */
    base: number;
    startedAt: number;
    listeners: Set<PreparationListener>;
  }
>();

/** The video's progress on the submit screen: converting first, then sending. */
export type VideoUploadProgress = {
  phase: "preparing" | "uploading";
  percent: number;
  /** The file this reading is for, so several videos can share one progress bar. */
  file?: File;
  /** Seconds left in this phase, once there is a pace to go by. */
  secondsLeft?: number | null;
};

/**
 * Seconds left of a conversion at its pace so far (finding 240: phones took
 * up to 162 s with no estimate). Null for the first 3 seconds and 5%, when
 * the pace is not yet known, and at 100%.
 */
export function conversionSecondsLeft(
  startedAt: number,
  percent: number,
  now = Date.now()
): number | null {
  const elapsed = (now - startedAt) / 1000;
  if (percent < 5 || percent >= 100 || elapsed < 3) return null;
  return Math.ceil((elapsed * (100 - percent)) / percent);
}

/** How many preparations are still reporting progress (for tests). */
export function pendingVideoPreparationCount(): number {
  return preparationProgress.size;
}

function watchPreparation(file: File, listener: PreparationListener): () => void {
  const entry = preparationProgress.get(file);
  if (!entry) return () => {};
  listener(entry.percent, conversionSecondsLeft(entry.startedAt, entry.attempt));
  entry.listeners.add(listener);
  return () => entry.listeners.delete(listener);
}
const MAX_CONCURRENT_VIDEO_UPLOADS = 1;
let activeUploads = 0;
const waitingUploads: Array<() => void> = [];

async function withUploadSlot<T>(upload: () => Promise<T>): Promise<T> {
  if (activeUploads >= MAX_CONCURRENT_VIDEO_UPLOADS)
    await new Promise<void>((resolve) => waitingUploads.push(resolve));
  else activeUploads++;
  try {
    return await upload();
  } finally {
    const next = waitingUploads.shift();
    if (next) next();
    else activeUploads--;
  }
}

/** The form's length rule, checked again at submit: a post's kind can change after the pick. */
function assertVideoLength(seconds: number | null, maxSeconds: number): void {
  const problem = videoLengthProblem(seconds, maxSeconds);
  if (problem) throw new VideoTranscodeError(`${problem}.`);
}

function releaseDeferredTranscode(file: File): void {
  const release = transcodeReleases.get(file);
  if (!release) return;
  transcodeReleases.delete(file);
  release();
}

function createDeferredTranscodeGate(file: File, delayMs: number): () => Promise<void> {
  let resolved = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveWait: (() => void) | null = null;
  const finish = () => {
    if (resolved) return;
    resolved = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (transcodeReleases.get(file) === finish) {
      transcodeReleases.delete(file);
    }
    resolveWait?.();
    resolveWait = null;
  };
  transcodeReleases.set(file, finish);
  return () => {
    if (resolved) return Promise.resolve();
    return new Promise<void>((resolve) => {
      resolveWait = resolve;
      timer = setTimeout(finish, delayMs);
    });
  };
}

async function prepareVideoForUpload(
  file: File,
  beforeTranscode?: () => Promise<void>
): Promise<PreparedVideo> {
  if (!beforeTranscode) {
    releaseDeferredTranscode(file);
  }
  // A larger original is accepted only to be converted; 50 MB caps the stored file.
  if (!file.size || file.size > MAX_VIDEO_ORIGINAL_BYTES) {
    throw new VideoTranscodeError("Select a non-empty video up to 300 MB.");
  }
  const existing = preparedVideoUploads.get(file);
  if (existing) {
    return existing;
  }

  const progress = {
    percent: 0,
    attempt: 0,
    base: 0,
    startedAt: Date.now(),
    listeners: new Set<PreparationListener>(),
  };
  preparationProgress.set(file, progress);
  const onProgress = (attempt: number) => {
    // A fallback encoder starts again from 0%: the estimate's pace starts again
    // with it, and the bar fills what is left from where it stood, so both
    // reach the end together. The bar keeps at least 10% to fill, so a failed
    // attempt that reached 100% does not leave it full while time counts down.
    if (attempt < progress.attempt) {
      progress.startedAt = Date.now();
      progress.base = Math.min(progress.percent, 90);
    }
    progress.attempt = attempt;
    progress.percent = Math.round(progress.base + ((100 - progress.base) * attempt) / 100);
    const left = conversionSecondsLeft(progress.startedAt, attempt);
    for (const listener of progress.listeners) listener(progress.percent, left);
  };

  // Kept as it is when it meets the keep rule, else remuxed or converted; a
  // video whose headers cannot be read is converted, so what is uploaded can
  // be measured (an empty track or a trailer can hide its length).
  const prepared = prepareVideoUpload(
    file,
    beforeTranscode ? { onProgress, beforeTranscode } : { onProgress }
  )
    .then((prepared) => ({ ...prepared, file: normalizeSelectedFile(prepared.file) }))
    .catch((error) => {
      preparedVideoUploads.delete(file);
      throw error;
    })
    .finally(() => {
      releaseDeferredTranscode(file);
      progress.listeners.clear();
      if (preparationProgress.get(file) === progress) preparationProgress.delete(file);
    });
  preparedVideoUploads.set(file, prepared);
  return prepared;
}

/**
 * The video the cover frame is taken from: the prepared (kept, remuxed or
 * converted) file, so the frame matches what plays. When preparation fails
 * the original is used; the submit shows why the video cannot go up.
 */
export function prepareVideoForCover(
  file: File,
  onProgress: (percent: number) => void
): Promise<File> {
  const preparing = prepareVideoForUpload(file);
  const stopWatching = watchPreparation(file, onProgress);
  return preparing
    .then(
      (prepared) => prepared.file,
      () => file
    )
    .finally(stopWatching);
}

/** Whether this video is still being kept, remuxed or converted (a submit may wait for it). */
export function isVideoPreparing(file: File | undefined): boolean {
  return !!file && preparationProgress.has(file);
}

/** No cover frame could be taken at submit for a post that needs one. */
export class VideoCoverMissingError extends Error {
  override name = "VideoCoverMissingError";
  constructor() {
    super(VIDEO_COVER_NEEDED);
  }
}

/**
 * The cover to upload with a video at submit: the one chosen, or, when the
 * poster submitted before the frame picker had a frame (its original could
 * not be shown and the video was still being prepared), a frame from the
 * prepared video at 1 s. No submit goes out without a cover just because the
 * preparation was still running. When no frame can be taken (a 15 s timeout
 * or a canvas failure) and the post has no photo (`required`), the submit
 * stops with VideoCoverMissingError instead of saving a post with no cover.
 */
export async function videoCoverForSubmit(
  video: File | undefined,
  cover: File[],
  required = false
): Promise<File[]> {
  // The server makes the cover picture of a video this browser cannot show.
  if (cover.length > 0 || !video || needsServerCover(video)) return cover;
  const frame = await extractVideoFrame(await prepareVideoForCover(video, () => {}));
  if (frame) return [frame];
  // A video the phone could not prepare goes up held: the server makes its cover too.
  if (
    required &&
    !(await prepareVideoForUpload(video).then(
      (prepared) => prepared.held,
      () => false
    ))
  )
    throw new VideoCoverMissingError();
  return [];
}

export function prewarmVideoForFastUpload(file: File): Promise<PreparedVideo> {
  return prepareVideoForUpload(file);
}

export function prewarmVideosForFastUpload(files: File[], options?: { delayMs?: number }): void {
  const delayMs = options?.delayMs ?? 0;
  for (const file of files) {
    if (delayMs > 0 && preparedVideoUploads.has(file)) {
      continue;
    }
    const beforeTranscode = delayMs > 0 ? createDeferredTranscodeGate(file, delayMs) : undefined;
    void prepareVideoForUpload(file, beforeTranscode).catch((error) => {
      log.warn("Background video preparation failed; submit will surface the upload error", {
        filename: file.name,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
}

export async function uploadVideoWithFastPath({
  file,
  area,
  uploadViaServer,
  maxSeconds = MAX_VIDEO_SECONDS,
  onProgress,
}: {
  file: File;
  area: UploadArea;
  uploadViaServer: (
    file: File,
    onUploadProgress: (percent: number) => void,
    report: VideoReport
  ) => Promise<string>;
  /** The post kind's limit: events 60 s, every other video 120 s. */
  maxSeconds?: number;
  onProgress?: (progress: VideoUploadProgress) => void;
}): Promise<string> {
  // A readable original over the limit is refused before any conversion work.
  // An unreadable one (MediaRecorder WebM, some MOV) is measured once converted.
  const original = await readVideoLengthSeconds(file);
  if (original !== null) assertVideoLength(original, maxSeconds);
  let uploads = uploadedVideos.get(file);
  if (!uploads) {
    uploads = new Map();
    uploadedVideos.set(file, uploads);
  }
  // The limit is part of the key: an upload checked against 2 minutes is not
  // reused for an event (1 minute).
  const slot = `${area}:${maxSeconds}`;
  const existing = uploads.get(slot);
  if (existing && existing.expires > Date.now()) return existing.promise;

  // Retain successful work during a form retry; failed attempts remain retryable.
  // File identity and upload area prevent unrelated selections sharing results.
  const entry = { promise: Promise.resolve(""), expires: Infinity };
  entry.promise = (async () => {
    const preparing = prepareVideoForUpload(file);
    const stopWatching = watchPreparation(file, (percent, secondsLeft) =>
      onProgress?.({ phase: "preparing", percent, file, secondsLeft })
    );
    let prepared: PreparedVideo;
    try {
      prepared = await preparing;
    } finally {
      stopWatching();
    }
    const uploadFile = prepared.file;
    // What is uploaded must itself have a readable length within the limit.
    assertVideoLength(
      uploadFile === file && original !== null
        ? original
        : await readVideoLengthSeconds(uploadFile),
      maxSeconds
    );
    // Every video goes through the server-validated /api/media/upload route;
    // the direct-to-storage routes it once tried first are retired.
    const url = await withUploadSlot(() => {
      const transferStarted = Date.now();
      onProgress?.({ phase: "uploading", percent: 0, file });
      return uploadViaServer(
        uploadFile,
        (percent) => {
          const secondsLeft = conversionSecondsLeft(transferStarted, percent);
          onProgress?.({
            phase: "uploading",
            percent,
            file,
            ...(secondsLeft == null ? {} : { secondsLeft }),
          });
        },
        prepared
      );
    });
    if (!url) throw new Error("Video upload returned no URL. Please retry.");
    // Release the prepared blob once the uploaded URL is cached in uploadedVideos.
    preparedVideoUploads.delete(file);
    entry.expires = Date.now() + 30 * 60_000;
    return url;
  })().catch((error) => {
    if (uploads.get(slot) === entry) uploads.delete(slot);
    throw error;
  });
  uploads.set(slot, entry);
  return entry.promise;
}
