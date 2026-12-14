/**
 * Prepares a picked video for upload (video plan, phase 1b), with the keep
 * rule the upload server enforces (video-rule.ts):
 * - an MP4 that already meets the rule is kept untouched;
 * - a file whose streams meet it but whose container does not (MOV, moov at
 *   the end, extra tracks) is remuxed: streams copied, nothing re-encoded;
 * - anything else is converted.
 * A remux or conversion whose output still breaks the rule (or that fails or
 * times out) blocks the upload, except for an MP4 within the stored size: it
 * goes up as it is and the server converts it (serverConverts below).
 *
 * The phone's own encoder (WebCodecs, video-webcodecs.ts) is tried first and
 * FFmpeg WASM (video-compressor.ts) is the fallback, each with its own time
 * budget. Both are lazy-loaded only
 * for a remux or conversion, so a kept file and pages without uploads pay
 * nothing.
 */
import { needsServerCover } from "@/lib/media/video-decode-client";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";
import { MAX_CONVERTED_BITS_PER_SECOND } from "@/lib/media/video-compressor";
import { readVideoBlobFacts, type VideoFileFacts } from "@/lib/media/video-length";
import {
  videoPreparation,
  videoRuleProblem,
  type VideoEncoderName,
  type VideoReport,
  type VideoSource,
} from "@/lib/media/video-rule";
import { detectMimeFromMagicBytes } from "@/lib/utils/file-validation";

/** Shown when a required conversion fails. */
const VIDEO_CONVERSION_FAILED_MESSAGE =
  "We couldn't convert this video. Film it in 720p or export it as MP4, then try again.";
const VIDEO_TOO_LARGE_MESSAGE =
  "The converted video is larger than 50 MB. Film it in 720p or export it as MP4, then try again.";
const VIDEO_TOO_SLOW_MESSAGE =
  "This video took too long to convert. Film it in 720p or export it as MP4, then try again.";

export class VideoTranscodeError extends Error {
  constructor(message = VIDEO_CONVERSION_FAILED_MESSAGE) {
    super(message);
    this.name = "VideoTranscodeError";
  }
}

/** The file to upload and how it was made (sent with it and stored with its facts). */
export type PreparedVideo = { file: File } & VideoReport;

/** The lowest, so a tiny original still converts to a watchable picture. */
const MIN_CONVERTED_BITS_PER_SECOND = 600_000;

/**
 * A conversion's video bitrate: at most `maxBitsPerSecond` (2 Mbps for FFmpeg
 * WASM, 3 Mbps for hardware 1080p WebCodecs), and never more than the picked
 * file's own average, so a small, efficiently coded original (an iPhone HEVC
 * clip) does not come out several times bigger.
 */
export function convertedVideoBitrate(
  facts: VideoFileFacts | null,
  sizeBytes: number,
  maxBitsPerSecond = MAX_CONVERTED_BITS_PER_SECOND
): number {
  if (!facts || !(facts.seconds > 0)) return maxBitsPerSecond;
  const own = (sizeBytes * 8) / facts.seconds;
  return Math.round(Math.min(maxBitsPerSecond, Math.max(MIN_CONVERTED_BITS_PER_SECOND, own)));
}

// Phone encodes can take several minutes, especially on a cold WASM download.
const PREPARATION_TIMEOUT_MS = 10 * 60_000;
/** The phone's own encoder is fast when it works; a stalled one is given up sooner. */
const WEBCODECS_TIMEOUT_MS = 4 * 60_000;
let preparationQueue: Promise<void> = Promise.resolve();

function createTimeoutSignal(ms: number): {
  signal: AbortSignal;
  promise: Promise<never>;
  cancel: () => void;
  timedOut: () => boolean;
} {
  const controller = new AbortController();
  let didTimeOut = false;
  let timeoutId: ReturnType<typeof setTimeout>;
  const promise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      didTimeOut = true;
      const error = new DOMException("Video compression timed out", "AbortError");
      controller.abort(error);
      reject(error);
    }, ms);
  });

  return {
    signal: controller.signal,
    promise,
    cancel: () => clearTimeout(timeoutId),
    timedOut: () => didTimeOut,
  };
}

type VideoPreparationOptions = {
  timeoutMs?: number;
  /** Remux or conversion progress (0-100), from the encoder. */
  onProgress?: (percent: number) => void;
  /** Optional gate awaited only when heavy remuxing or conversion is needed. */
  beforeTranscode?: () => Promise<void>;
};

export function prepareVideoUpload(
  file: File,
  options?: VideoPreparationOptions
): Promise<PreparedVideo> {
  // A WASM instance holds both the input and output in memory. Multiple phone
  // videos must not compete for CPU/memory, or consume their timeout in a queue.
  // A video this browser cannot show goes up as it is (the server converts it).
  if (needsServerCover(file))
    return Promise.resolve({ file, source: "kept", originalBytes: file.size, held: true });
  const prepared = preparationQueue.then(() =>
    prepareVideo(file, options).catch((error: unknown) => serverConverts(file, error))
  );
  preparationQueue = prepared.then(
    () => undefined,
    () => {
      // The caller receives this failure through `prepared`; the queue only waits.
    }
  );
  return prepared;
}

/**
 * When the phone cannot prepare a video (video plan, phase 3): an MP4 or MOV
 * whose headers can be read and that fits the stored size goes up as it is;
 * the server keeps it private and converts it after upload
 * (src/lib/media/video-copies.ts). Anything else keeps the preparation's error.
 */
async function serverConverts(file: File, error: unknown): Promise<PreparedVideo> {
  if (
    !(error instanceof VideoTranscodeError) ||
    file.size > MAX_VIDEO_UPLOAD_BYTES ||
    !((await isMp4(file)) || (await isMp4(file, "video/quicktime"))) ||
    !(await readVideoBlobFacts(file))
  )
    throw error;
  return { file, source: "kept", originalBytes: file.size, held: true };
}

/** Whether the file is an MP4 (or `type`) by its type and by its first bytes, as the server checks. */
async function isMp4(file: Blob, type = "video/mp4"): Promise<boolean> {
  const declared = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (declared && declared !== type) return false;
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return detectMimeFromMagicBytes(head) === type;
}

/** How a picked video will be prepared, from its headers only. */
async function planPreparation(file: Blob): Promise<{
  source: VideoSource;
  facts: VideoFileFacts | null;
}> {
  const facts = await readVideoBlobFacts(file);
  return { source: videoPreparation(facts, file.size, await isMp4(file)), facts };
}

/**
 * Whether this video is remuxed or converted before upload (it is not an MP4
 * that meets the keep rule as it is).
 */
export async function videoNeedsConversion(file: Blob): Promise<boolean> {
  return (await planPreparation(file)).source !== "kept";
}

/** Runs one encoder; a failure or a timeout throws. */
async function encode(
  encoder: VideoEncoderName,
  file: File,
  mode: "remuxed" | "converted",
  facts: VideoFileFacts | null,
  signal: AbortSignal,
  onProgress?: (percent: number) => void
): Promise<File> {
  if (encoder === "webcodecs") {
    const { MAX_WEBCODECS_BITS_PER_SECOND, transcodeWithWebCodecs } =
      await import("@/lib/media/video-webcodecs");
    const maxBitrate =
      typeof MAX_WEBCODECS_BITS_PER_SECOND === "number" ? MAX_WEBCODECS_BITS_PER_SECOND : 3_000_000;
    return transcodeWithWebCodecs(file, {
      mode,
      facts,
      bitrate: convertedVideoBitrate(facts, file.size, maxBitrate),
      signal,
      ...(onProgress ? { onProgress } : {}),
    });
  }
  const { transcodeVideo } = await import("@/lib/media/video-compressor");
  return transcodeVideo(file, {
    mode,
    facts,
    bitrate: convertedVideoBitrate(facts, file.size),
    signal,
    ...(onProgress ? { onProgress } : {}),
  });
}

/** The output's keep-rule problem (null when it can be stored as it is). */
async function outputProblem(output: File) {
  const facts = await readVideoBlobFacts(output);
  return facts ? videoRuleProblem(facts, output.size) : "unreadable";
}

async function prepareVideo(file: File, options?: VideoPreparationOptions): Promise<PreparedVideo> {
  const { source, facts } = await planPreparation(file);
  if (source === "kept") return { file, source };
  if (options?.beforeTranscode) {
    await options.beforeTranscode();
  }
  const { webCodecsAvailable } = await import("@/lib/media/video-webcodecs");
  const encoders: VideoEncoderName[] = webCodecsAvailable() ? ["webcodecs", "ffmpeg"] : ["ffmpeg"];
  // A remux takes seconds; one whose output still breaks the rule (a
  // container the copy cannot fix) falls back to a conversion.
  const modes: Array<"remuxed" | "converted"> =
    source === "remuxed" ? ["remuxed", "converted"] : ["converted"];
  // The phone's encoder gets a shorter budget of its own, so a hung attempt
  // still leaves FFmpeg (downloaded only when needed) its whole deadline.
  const total = options?.timeoutMs ?? PREPARATION_TIMEOUT_MS;
  const deadlines = new Map<VideoEncoderName, ReturnType<typeof createTimeoutSignal>>();
  const deadline = (encoder: VideoEncoderName) => {
    let timeout = deadlines.get(encoder);
    if (!timeout) {
      timeout = createTimeoutSignal(
        encoder === "webcodecs" ? Math.min(WEBCODECS_TIMEOUT_MS, total) : total
      );
      timeout.promise.catch(() => {
        // Raced by each attempt, which reports it.
      });
      deadlines.set(encoder, timeout);
    }
    return timeout;
  };
  let tooLarge = false;
  // Set when a remux finished but its output broke the rule: another remux
  // copies the same streams into the same container, so it is not repeated.
  let remuxBrokeRule = false;
  try {
    // Every way of the phone's encoder (cheap) before FFmpeg (a 32 MB download
    // that holds the whole original in memory).
    for (const encoder of encoders) {
      for (const mode of modes) {
        if (mode === "remuxed" && remuxBrokeRule) continue;
        const timeout = deadline(encoder);
        if (timeout.timedOut()) break;
        let output: File;
        try {
          output = await Promise.race([
            encode(encoder, file, mode, facts, timeout.signal, options?.onProgress),
            timeout.promise,
          ]);
        } catch (error) {
          if (timeout.timedOut() && encoder === "ffmpeg") {
            throw new VideoTranscodeError(VIDEO_TOO_SLOW_MESSAGE);
          }
          console.warn("[video] preparation failed", { mode, encoder, error });
          continue;
        }
        const problem = await outputProblem(output);
        if (problem === null && output.size <= MAX_VIDEO_UPLOAD_BYTES)
          return { file: output, source: mode, encoder, originalBytes: file.size };
        tooLarge ||= problem === "file_size" || output.size > MAX_VIDEO_UPLOAD_BYTES;
        if (mode === "remuxed") remuxBrokeRule = true;
        console.warn("[video] output breaks the keep rule", { mode, encoder, problem });
      }
    }
    if (deadlines.get("ffmpeg")?.timedOut()) throw new VideoTranscodeError(VIDEO_TOO_SLOW_MESSAGE);
  } finally {
    for (const timeout of deadlines.values()) timeout.cancel();
  }
  throw new VideoTranscodeError(tooLarge ? VIDEO_TOO_LARGE_MESSAGE : undefined);
}
