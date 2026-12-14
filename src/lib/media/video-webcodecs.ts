/**
 * Remux and conversion with the phone's own video chip (video plan, phase 2).
 * WebCodecs decodes and encodes; Mediabunny reads the picked file in slices
 * and writes a faststart MP4. It runs first because it is several times faster
 * than FFmpeg in the page and needs no 32 MB download. Where WebCodecs or an
 * H.264 or AAC encoder is missing, or the work fails, the caller falls back to
 * FFmpeg (video-compressor.ts); the caller checks every output against the
 * keep rule either way.
 *
 * Convert: H.264 at the target bitrate, capped at 1080p (long edge 1920, short
 * edge 1080, never upscaled) to preserve crisp phone video inside the keep
 * rule, 30 fps at most, 2-second key frames, rotation drawn into the picture;
 * AAC sound copied, other sound encoded as AAC 128 kbps. Remux: the streams
 * copied into a faststart MP4.
 */
import { withMp4Extension, type TranscodeOptions } from "@/lib/media/video-compressor";

/** Hardware WebCodecs conversion cap: full 1080p within the 4 Mbps / 50 MB keep rule. */
const MAX_WEBCODECS_LONG_EDGE = 1920;
const MAX_WEBCODECS_SHORT_EDGE = 1080;
/** 3 Mbps video + 128 kbps audio stays under the 4 Mbps rule and under 50 MB for 2-minute clips. */
export const MAX_WEBCODECS_BITS_PER_SECOND = 3_000_000;

/** Whether this browser has the WebCodecs encoder and decoder at all. */
export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder === "function" && typeof VideoDecoder === "function";
}

/** The output size for a picture of this size: within 1920 x 1080 either way, even, never larger. */
export function convertedSize(width: number, height: number) {
  if (!(width > 0 && height > 0)) return { width: 2, height: 2 };
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, MAX_WEBCODECS_LONG_EDGE / long, MAX_WEBCODECS_SHORT_EDGE / short);
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

export async function transcodeWithWebCodecs(file: File, options: TranscodeOptions): Promise<File> {
  const {
    ALL_FORMATS,
    BlobSource,
    BufferTarget,
    Conversion,
    Input,
    Mp4OutputFormat,
    Output,
    Quality,
  } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const convert = options.mode === "converted";
    const fps = options.facts?.video.fps ?? 0;
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      // Strip camera/device metadata (GPS, model, timestamps), matching FFmpeg -map_metadata -1.
      tags: {},
      showWarnings: false,
      ...(convert
        ? {
            video: async (track) => {
              const width =
                typeof track.getDisplayWidth === "function"
                  ? await track.getDisplayWidth()
                  : track.displayWidth;
              const height =
                typeof track.getDisplayHeight === "function"
                  ? await track.getDisplayHeight()
                  : track.displayHeight;
              return {
                ...convertedSize(width, height),
                fit: "fill" as const,
                codec: "avc" as const,
                quality: new Quality({
                  bitrate: options.bitrate ?? MAX_WEBCODECS_BITS_PER_SECOND,
                }),
                keyFrameInterval: 2,
                // 30 fps only when the source is faster (or its rate is unknown).
                ...(fps > 0 && fps <= 30.5 ? {} : { frameRate: 30 }),
                allowRotationMetadata: false,
                forceTranscode: true,
              };
            },
            // Copy AAC packets directly without touching AudioEncoder (many Android/desktop
            // browsers lack an AAC AudioEncoder); only re-encode non-AAC audio.
            audio: async (track) =>
              (await track.getCodec()) === "aac"
                ? {}
                : { codec: "aac" as const, quality: new Quality({ bitrate: 128_000 }) },
          }
        : {
            // Force packet copying in remux mode (with small shift tolerance for iPhone MOV
            // B-frame/edit-list offsets) so remux never silently runs a full transcode.
            copy: { mode: "forced" as const, shiftTolerance: 0.5 },
          }),
    });
    // The picture and, when the file has one, the sound must both be in the
    // output: a track the browser cannot decode or encode is never dropped.
    const used = conversion.utilizedTracks;
    const sound = await input.getPrimaryAudioTrack();
    if (
      !conversion.isValid ||
      !used.some((track) => track.isVideoTrack()) ||
      (sound && !used.some((track) => track.isAudioTrack()))
    ) {
      throw new Error("This browser cannot convert this video with its own encoder");
    }
    if (options.onProgress) {
      const report = options.onProgress;
      conversion.onProgress = (progress) => report(Math.round(Math.min(progress, 1) * 100));
    }
    const cancel = () => void conversion.cancel();
    options.signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (options.signal?.aborted) throw new DOMException("Compression aborted", "AbortError");
      await conversion.execute();
    } finally {
      options.signal?.removeEventListener("abort", cancel);
    }
    if (options.signal?.aborted) throw new DOMException("Compression aborted", "AbortError");
    if (!target.buffer?.byteLength) throw new Error("Video encoder produced an empty file");
    return new File([target.buffer], withMp4Extension(file.name), {
      type: "video/mp4",
      lastModified: Date.now(),
    });
  } finally {
    input.dispose();
  }
}
