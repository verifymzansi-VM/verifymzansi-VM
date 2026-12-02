/**
 * The keep rule for stored videos (video plan, phase 1): an MP4 every phone
 * browser plays as it is. The upload server checks every video against it
 * (src/lib/foundation/media-upload.ts); the posting forms use the same rule
 * to decide whether a picked file is kept, remuxed or converted
 * (videoPreparation, used by compress-before-upload.ts).
 *
 * Only headers are read (video-length.ts), nothing is decoded. Profiles 66,
 * 77 and 100 (Baseline, Main, High) are 8-bit 4:2:0 by definition.
 */
import { MAX_VIDEO_ORIGINAL_BYTES } from "./upload-policy";
import type { VideoFileFacts } from "./video-length";

/** The stored-video cap (also checked before any parsing). */
const MAX_KEPT_VIDEO_BYTES = 52_428_800;
/** Average bitrate of the whole file: size x 8 / length. */
export const MAX_KEPT_VIDEO_BITS_PER_SECOND = 4_000_000;

const PROFILES = new Set([66, 77, 100]);
const MAX_LEVEL = 42;
const MAX_LONG_EDGE = 1920;
/** 1080p is often coded as 1088 lines (whole 16-pixel macroblocks). */
const MAX_SHORT_EDGE = 1088;
/** 60 fps is kept only up to 720p; tolerance covers 29.97 and variable rates. */
const HIGH_FPS_SHORT_EDGE = 720;
const FPS_TOLERANCE = 0.5;

export type VideoRuleProblem =
  | "not_faststart"
  | "video_codec"
  | "video_profile"
  | "video_level"
  | "video_size"
  | "video_fps"
  | "audio_codec"
  | "extra_tracks"
  | "file_size"
  | "bitrate"
  /** Not an MP4 (a MOV the phone could not convert): never the rule's own answer. */
  | "container"
  /** The phone could not show or prepare it (its report says held): never the rule's own answer. */
  | "playback";

/** What a member is told when the server refuses a video under the rule. */
export const VIDEO_RULE_MESSAGE =
  "This video can't be stored as it is. Refresh the page and choose it again, or export it as MP4 (H.264, up to 1080p).";

/** The first rule the file breaks, or null when it can be stored as it is. */
export function videoRuleProblem(
  facts: VideoFileFacts,
  sizeBytes: number
): VideoRuleProblem | null {
  const { video } = facts;
  const longEdge = Math.max(video.width, video.height);
  const shortEdge = Math.min(video.width, video.height);
  const maxFps = (shortEdge <= HIGH_FPS_SHORT_EDGE ? 60 : 30) + FPS_TOLERANCE;
  if (!facts.faststart) return "not_faststart";
  if (facts.videoTracks !== 1 || (video.codec !== "avc1" && video.codec !== "avc3"))
    return "video_codec";
  if (video.profile === null || !PROFILES.has(video.profile)) return "video_profile";
  if (video.level === null || video.level > MAX_LEVEL) return "video_level";
  if (!shortEdge || longEdge > MAX_LONG_EDGE || shortEdge > MAX_SHORT_EDGE) return "video_size";
  if (!(video.fps > 0 && video.fps <= maxFps)) return "video_fps";
  if (facts.audioTracks > 1 || facts.audio === "other") return "audio_codec";
  if (facts.otherTracks > 0) return "extra_tracks";
  if (sizeBytes > MAX_KEPT_VIDEO_BYTES) return "file_size";
  if ((sizeBytes * 8) / facts.seconds > MAX_KEPT_VIDEO_BITS_PER_SECOND) return "bitrate";
  return null;
}

/** How the posting form prepares a picked video (phase 1b), sent with its facts. */
export type VideoSource = "kept" | "remuxed" | "converted";
const VIDEO_SOURCES: readonly VideoSource[] = ["kept", "remuxed", "converted"];
/** What remuxed or converted it: the phone's video chip (WebCodecs) or FFmpeg in the page. */
export type VideoEncoderName = "webcodecs" | "ffmpeg";
const VIDEO_ENCODERS: readonly VideoEncoderName[] = ["webcodecs", "ffmpeg"];

/**
 * What the posting form says about a prepared video: how it was made, by
 * which encoder and how big the picked original was (measurements only,
 * stored with the video's facts), and `held` when the phone could not show or
 * prepare it: the server then keeps it private and converts it, and makes the
 * post's cover picture from it.
 */
export type VideoReport = {
  source: VideoSource;
  encoder?: VideoEncoderName;
  originalBytes?: number;
  held?: true;
};

/** The request headers that carry a video's report with its upload. */
const VIDEO_REPORT_HEADERS = {
  source: "x-video-source",
  encoder: "x-video-encoder",
  originalBytes: "x-video-original-bytes",
  held: "x-video-held",
} as const;

export function videoReportHeaders(report: VideoReport | undefined): Record<string, string> {
  if (!report) return {};
  return {
    [VIDEO_REPORT_HEADERS.source]: report.source,
    ...(report.encoder ? { [VIDEO_REPORT_HEADERS.encoder]: report.encoder } : {}),
    ...(report.originalBytes
      ? { [VIDEO_REPORT_HEADERS.originalBytes]: String(report.originalBytes) }
      : {}),
    ...(report.held ? { [VIDEO_REPORT_HEADERS.held]: "1" } : {}),
  };
}

/** The report a request carries; anything unknown or out of range is left out. */
export function readVideoReport(headers: Pick<Headers, "get">): VideoReport | undefined {
  const source = VIDEO_SOURCES.find((value) => value === headers.get(VIDEO_REPORT_HEADERS.source));
  if (!source) return undefined;
  const encoder = VIDEO_ENCODERS.find(
    (value) => value === headers.get(VIDEO_REPORT_HEADERS.encoder)
  );
  const bytes = headers.get(VIDEO_REPORT_HEADERS.originalBytes) ?? "";
  const originalBytes = /^[1-9][0-9]{0,9}$/.test(bytes) ? Number(bytes) : 0;
  return {
    source,
    ...(encoder && source !== "kept" ? { encoder } : {}),
    ...(originalBytes <= MAX_VIDEO_ORIGINAL_BYTES && originalBytes > 0 ? { originalBytes } : {}),
    ...(headers.get(VIDEO_REPORT_HEADERS.held) === "1" ? { held: true as const } : {}),
  };
}

/**
 * What the phone does with a picked video before upload:
 * - `kept`: an MP4 that already meets the rule goes up untouched;
 * - `remuxed`: only the container is wrong (MOV, moov at the end, extra
 *   tracks or a second sound track), so the streams are copied into a new
 *   faststart MP4 without re-encoding;
 * - `converted`: anything else (or unreadable headers) is re-encoded.
 * `mp4` says the file is an MP4 by its type and its first bytes, as the
 * upload server checks.
 */
export function videoPreparation(
  facts: VideoFileFacts | null,
  sizeBytes: number,
  mp4: boolean
): VideoSource {
  if (!facts) return "converted";
  if (mp4 && videoRuleProblem(facts, sizeBytes) === null) return "kept";
  // A remux writes faststart, keeps only the first video and sound tracks
  // and drops every other track; the streams themselves are unchanged.
  const remuxed: VideoFileFacts = {
    ...facts,
    faststart: true,
    videoTracks: Math.min(facts.videoTracks, 1),
    audioTracks: Math.min(facts.audioTracks, 1),
    otherTracks: 0,
  };
  return videoRuleProblem(remuxed, sizeBytes) === null ? "remuxed" : "converted";
}

/**
 * Ranges the database accepts for stored facts (update 20261127114113): a
 * crafted file can claim more (16-bit sizes, any frame rate, any four bytes as
 * the codec), and the store must never refuse what the rule only logs.
 */
const MAX_STORED_EDGE = 20_000;
const MAX_STORED_FPS = 1000;

/** At most 8 printable ASCII characters; anything else becomes `?`. */
function printableCodec(codec: string): string {
  return codec.slice(0, 8).replace(/[^ -~]/g, "?") || "?";
}

/**
 * The facts stored with an uploaded video (`video_facts` on its media row):
 * what the file is, which rule it broke (null when none) and the posting
 * form's report (how it was made, by which encoder, the original's size).
 * Length, size and so bitrate are already stored on the row.
 */
export function videoUploadFacts(
  facts: VideoFileFacts,
  problem: VideoRuleProblem | null,
  report?: VideoReport
) {
  const { video } = facts;
  return {
    // The posting form's report, as the form says (measurements only).
    ...(report && VIDEO_SOURCES.includes(report.source) ? { source: report.source } : {}),
    ...(report?.encoder ? { encoder: report.encoder } : {}),
    ...(report?.originalBytes ? { original_bytes: report.originalBytes } : {}),
    codec: printableCodec(video.codec),
    ...(video.profile === null ? {} : { profile: video.profile }),
    ...(video.level === null ? {} : { level: video.level }),
    width: Math.min(video.width, MAX_STORED_EDGE),
    height: Math.min(video.height, MAX_STORED_EDGE),
    ...(Number.isFinite(video.fps)
      ? { fps: Math.min(Math.round(video.fps * 100) / 100, MAX_STORED_FPS) }
      : {}),
    faststart: facts.faststart,
    audio: facts.audio,
    problem,
  };
}
