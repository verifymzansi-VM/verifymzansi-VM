/**
 * Prepares a picked video for upload (video plan, phase 1b), with the keep
 * rule the upload server enforces (video-rule.ts):
 * - an MP4 that already meets the rule is kept untouched;
 * - a file whose streams meet it but whose container does not (MOV, moov at
 *   the end, extra tracks) is remuxed: streams copied, nothing re-encoded;
 * - anything else is converted.
 * A remux or conversion whose output still breaks the rule (or that fails or
 * times out) blocks the upload: the original is never published.
 *
 * The phone's own encoder (WebCodecs, video-webcodecs.ts) is tried first and
 * FFmpeg WASM (video-compressor.ts) is the fallback. Both are lazy-loaded only
 * for a remux or conversion, so a kept file and pages without uploads pay
 * nothing.
 */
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
 * A conversion's video bitrate: at most 2 Mbps, and never more than the
 * picked file's own average, so a small, efficiently coded original (an
 * iPhone HEVC clip) does not come out several times bigger.
 */
export function convertedVideoBitrate(facts: VideoFileFacts | null, sizeBytes: number): number {
  if (!facts || !(facts.seconds > 0)) return MAX_CONVERTED_BITS_PER_SECOND;
  const own = (sizeBytes * 8) / facts.seconds;
  return Math.round(
    Math.min(MAX_CONVERTED_BITS_PER_SECOND, Math.max(MIN_CONVERTED_BITS_PER_SECOND, own))
  );
}

// Phone encodes can take several minutes, especially on a cold WASM download.
const PREPARATION_TIMEOUT_MS = 10 * 60_000;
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
};

export function prepareVideoUpload(
  file: File,
  options?: VideoPreparationOptions
): Promise<PreparedVideo> {
  // A WASM instance holds both the input and output in memory. Multiple phone
  // videos must not compete for CPU/memory, or consume their timeout in a queue.
  const prepared = preparationQueue.then(() => prepareVideo(file, options));
  preparationQueue = prepared.then(
    () => undefined,
    () => {
      // The caller receives this failure through `prepared`; the queue only waits.
    }
  );
  return prepared;
}

/** Whether the file is an MP4 by its type and by its first bytes, as the server checks. */
async function isMp4(file: Blob): Promise<boolean> {
  if (file.type !== "video/mp4") return false;
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return detectMimeFromMagicBytes(head) === "video/mp4";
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
  const options = {
    mode,
    facts,
    bitrate: convertedVideoBitrate(facts, file.size),
    signal,
    ...(onProgress ? { onProgress } : {}),
  };
  if (encoder === "webcodecs") {
    const { transcodeWithWebCodecs } = await import("@/lib/media/video-webcodecs");
    return transcodeWithWebCodecs(file, options);
  }
  const { transcodeVideo } = await import("@/lib/media/video-compressor");
  return transcodeVideo(file, options);
}

/** The output's keep-rule problem (null when it can be stored as it is). */
async function outputProblem(output: File) {
  const facts = await readVideoBlobFacts(output);
  return facts ? videoRuleProblem(facts, output.size) : "unreadable";
}

async function prepareVideo(file: File, options?: VideoPreparationOptions): Promise<PreparedVideo> {
  const { source, facts } = await planPreparation(file);
  if (source === "kept") return { file, source };
  const { webCodecsAvailable } = await import("@/lib/media/video-webcodecs");
  const encoders: VideoEncoderName[] = webCodecsAvailable() ? ["webcodecs", "ffmpeg"] : ["ffmpeg"];
  // A remux takes seconds; one whose output still breaks the rule (a
  // container the copy cannot fix) falls back to a conversion.
  const modes: Array<"remuxed" | "converted"> =
    source === "remuxed" ? ["remuxed", "converted"] : ["converted"];
  // One deadline for every attempt together.
  const timeout = createTimeoutSignal(options?.timeoutMs ?? PREPARATION_TIMEOUT_MS);
  timeout.promise.catch(() => {
    // Raced by each attempt, which reports it; it may also fire between two
    // attempts, when timedOut() stops the next one.
  });
  let tooLarge = false;
  try {
    for (const mode of modes) {
      for (const encoder of encoders) {
        let output: File;
        try {
          output = await Promise.race([
            encode(encoder, file, mode, facts, timeout.signal, options?.onProgress),
            timeout.promise,
          ]);
        } catch (error) {
          if (timeout.timedOut()) throw new VideoTranscodeError(VIDEO_TOO_SLOW_MESSAGE);
          console.warn("[video] preparation failed", { mode, encoder, error });
          continue;
        }
        const problem = await outputProblem(output);
        if (problem === null && output.size <= MAX_VIDEO_UPLOAD_BYTES)
          return { file: output, source: mode, encoder, originalBytes: file.size };
        tooLarge ||= problem === "file_size" || output.size > MAX_VIDEO_UPLOAD_BYTES;
        console.warn("[video] output breaks the keep rule", { mode, encoder, problem });
      }
    }
  } finally {
    timeout.cancel();
  }
  throw new VideoTranscodeError(tooLarge ? VIDEO_TOO_LARGE_MESSAGE : undefined);
}
