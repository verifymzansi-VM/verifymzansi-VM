// The video copies container (video plan, phase 3): FFmpeg behind a tiny HTTP
// server, reached only by its Worker (workers/video-copies.ts), with no
// internet access. One conversion at a time.
//
//   GET  /health                               200 when ready
//   POST /convert?mode=light|hd|cover|clean&original=<n>   body: the source video (MP4 or MOV)
//     200 with the MP4 copy (or, for cover, the JPEG); 204 when a light copy
//     would not be smaller than its source (the file posts play: the
//     converted one when there is one); 422 when FFmpeg fails; 503 while
//     another runs.
//
// light: short side 540 (never enlarged), H.264 Main CRF 26 capped at
//        900 kbps (quality-targeted VBR so low-motion shots stay small without
//        softening detail), AAC 96 kbps, at most 30 fps, faststart.
// hd:    within 1920x1080 (never enlarged), H.264 High, CRF 23 capped at
//        3 Mbps (or the source's own average, at least 600 kbps, when lower:
//        hdMaxrateKbps) with a 750 kbit buffer, AAC 128 kbps, at most 30 fps,
//        faststart: inside the keep rule (src/lib/media/video-rule.ts),
//        2 minutes under 50 MB, and even a 1-second clip stays under the
//        rule's 4 Mbps average (3 Mbps + 750 kbit + audio; checked by
//        src/lib/foundation/video-copy-jobs.test.ts).
// cover: one JPEG frame at 1 s (the first frame of a shorter clip), within
//        1080x1080 (never enlarged), no metadata: the cover picture of a post
//        whose video the phone could not show (made from the converted file).
// clean: the same video and audio streams, copied (nothing re-encoded) into a
//        faststart MP4 without the phone's metadata (make, model, recording
//        time, place): the file that replaces an upload kept as it came.
// All: only the first video and first audio track, no metadata (an output
// -map_metadata -1 drops file, stream and chapter tags); an HDR
// source (PQ or HLG) is tone-mapped to SDR BT.709 when this FFmpeg has the
// zscale and tonemap filters (else it is only converted to 8-bit).
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const PORT = 8080;
const MAX_INPUT_BYTES = 52_428_800;
const MAX_OUTPUT_BYTES = 52_428_800;
/** On 1 vCPU (standard-2) a 2-minute 4K HEVC conversion takes several minutes
 * and a light copy of the 1080p result one or two; anything longer is stuck.
 * Both (HD, then light, after up to a minute's start) stay inside the Worker
 * run's 15 minutes. */
const FFMPEG_TIMEOUT_MS = { hd: 10 * 60_000, light: 2 * 60_000, cover: 60_000, clean: 60_000 };
/** A cover picture is a photo: at most 5 MB, like every uploaded photo. */
const MAX_COVER_BYTES = 5_242_880;

// Every input is a local ISO media file. Use the same demuxer and I/O
// restrictions for metadata probes, thumbnails, clean copies and encodes.
const LOCAL_INPUT = [
  "-protocol_whitelist",
  "file",
  "-f",
  "mov",
  "-enable_drefs",
  "0",
  "-use_absolute_path",
  "0",
];
const COMMON = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", ...LOCAL_INPUT];
// prettier-ignore
const OUTPUT = [
  "-map", "0:v:0", "-map", "0:a:0?",
  "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
  // At most the platform's 2 minutes (120 999 ms) and the stored-file cap.
  "-t", "121", "-fs", "52428800",
  "-pix_fmt", "yuv420p", "-fpsmax", "30",
  // 2-second keyframes at 30 fps for responsive mobile seeking (matches client encoders).
  "-g", "60",
  "-movflags", "+faststart",
];
const SCALE = {
  // Short side at most 540, long side capped at 1280 so tall phone screen recordings
  // stay inside H.264 Level 3.1 macroblock limits; never enlarges.
  light:
    "scale=w='min(iw,if(gte(iw,ih),1280,540))':h='min(ih,if(gte(iw,ih),540,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2",
  hd: "scale=w='min(iw,if(gte(iw,ih),1920,1080))':h='min(ih,if(gte(iw,ih),1080,1920))':force_original_aspect_ratio=decrease:force_divisible_by=2",
  cover: "scale=w='min(iw,1080)':h='min(ih,1080)':force_original_aspect_ratio=decrease",
};
// prettier-ignore
const MODES = {
  light: [
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-level:v", "3.1",
    "-crf", "26", "-maxrate", "900k", "-bufsize", "1800k",
    "-c:a", "aac", "-b:a", "96k", "-ac", "2",
  ],
  hd: [
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-level:v", "4.1",
    "-crf", "23", "-maxrate", "3000k", "-bufsize", "750k",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2",
  ],
  // One frame as a JPEG (quality 3 of 31), no metadata.
  cover: ["-map", "0:v:0", "-map_metadata", "-1", "-frames:v", "1", "-q:v", "3", "-f", "mjpeg"],
  // Streams copied as they are: no filters, no size or length change.
  clean: [
    "-map", "0:v:0", "-map", "0:a:0?",
    "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
    "-c", "copy", "-movflags", "+faststart",
  ],
};

/** HDR to SDR BT.709 (Hable), when this FFmpeg build has the filters. */
function toneMapFilter(mode, source) {
  const inputFallback = [
    source.needsPrimaries ? "pin=bt2020" : "",
    source.needsMatrix ? "min=bt2020nc" : "",
  ]
    .filter(Boolean)
    .join(":");
  const linear = inputFallback
    ? `zscale=${inputFallback}:t=linear:npl=100`
    : "zscale=t=linear:npl=100";
  // JPEG covers expect full (PC) range; H.264 MP4 output uses standard TV range.
  const out =
    mode === "cover"
      ? "zscale=t=bt709:m=bt709:r=pc,format=yuvj420p"
      : "zscale=t=bt709:m=bt709:r=tv";
  return `${linear},format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,${out}`;
}
const BT709 = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
const UNSPECIFIED_COLOR = /^(?:|unknown|reserved|unspecified)$/;
const canToneMap = (() => {
  const filters =
    spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout ?? "";
  const found = / zscale /.test(filters) && / tonemap /.test(filters);
  if (!found)
    console.warn("zscale or tonemap unavailable: HDR videos are converted without tone mapping");
  return found;
})();

/** The first video stream's transfer (HDR: PQ or HLG), color tags and frame rate. */
function probeVideo(input) {
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=color_transfer,color_primaries,color_space,avg_frame_rate",
      "-of",
      "default=noprint_wrappers=1",
      ...LOCAL_INPUT,
      input,
    ],
    { encoding: "utf8", timeout: 30_000 }
  );
  const out = probe.stdout ?? "";
  const lines = out.split(/\r?\n/);
  const field = (name) => {
    const prefix = `${name}=`;
    const line = lines.find((entry) => entry.startsWith(prefix));
    return line ? line.slice(prefix.length).trim() : "";
  };
  const [num, den] = (/avg_frame_rate=(\d+)\/(\d+)/.exec(out) ?? []).slice(1).map(Number);
  return {
    hdr: /color_transfer=(smpte2084|arib-std-b67)/.test(out),
    needsPrimaries: UNSPECIFIED_COLOR.test(field("color_primaries")),
    needsMatrix: UNSPECIFIED_COLOR.test(field("color_space")),
    fps: num > 0 && den > 0 ? num / den : 0,
  };
}

/** The source's length in seconds (0 when it cannot be read). */
function probeSeconds(input) {
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", ...LOCAL_INPUT, input],
    { encoding: "utf8", timeout: 30_000 }
  );
  return Number.parseFloat(probe.stdout ?? "") || 0;
}

/**
 * The HD conversion's video cap in kbit/s: 3 Mbps, but never above the
 * source's own average (size x 8 / length) and at least 600 kbps, so a small,
 * efficiently coded original (an iPhone HEVC clip) does not come out several
 * times bigger (finding 268). The phone's conversions follow the same rule
 * (convertedVideoBitrate, src/lib/media/compress-before-upload.ts).
 */
export function hdMaxrateKbps(sizeBytes, seconds) {
  if (!(sizeBytes > 0) || !(seconds > 0)) return 3000;
  return Math.round(Math.min(3000, Math.max(600, (sizeBytes * 8) / seconds / 1000)));
}

/** A mode's encoder settings; HD's cap follows its source (hdMaxrateKbps). */
function encoderSettings(mode, input, sizeBytes) {
  if (mode !== "hd") return MODES[mode];
  const cap = `${hdMaxrateKbps(sizeBytes, probeSeconds(input))}k`;
  return MODES.hd.map((value, at) => (MODES.hd[at - 1] === "-maxrate" ? cap : value));
}

/** The filters and colour tags for a mode: tone-mapped last when the source is HDR. */
function videoFilters(mode, input) {
  if (!canToneMap) return ["-vf", SCALE[mode]];
  const source = probeVideo(input);
  if (!source.hdr) return ["-vf", SCALE[mode]];
  // Smaller (and at most 30 fps, for a faster source) first: tone mapping
  // works on every pixel, so a 4K 60 fps source would cost several times more.
  const fps = mode !== "cover" && source.fps > 30.5 ? "fps=30," : "";
  return [
    "-vf",
    `${SCALE[mode]},${fps}${toneMapFilter(mode, source)}`,
    ...(mode === "cover" ? [] : BT709),
  ];
}

let busy = false;

function ffmpeg(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let errors = "";
    child.stderr.on("data", (chunk) => {
      if (errors.length < 2000) errors += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${errors.trim()}`));
    });
  });
}

function answer(response, status, text = "") {
  response.writeHead(status, { "Content-Type": "text/plain" });
  response.end(text);
}

/** Non-zero size of a file, or 0 when it is missing. */
async function sizeOf(file) {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/** The cover frame at 1 s, or the first frame when the clip is shorter. */
async function coverFrame(input, output) {
  const args = (seek) => [
    ...COMMON,
    ...(seek ? ["-ss", "1"] : []),
    "-i",
    input,
    ...videoFilters("cover", input),
    ...MODES.cover,
    output,
  ];
  try {
    await ffmpeg(args(true), FFMPEG_TIMEOUT_MS.cover);
  } catch {
    // A clip shorter than 1 s has no frame there.
  }
  if ((await sizeOf(output)) === 0) await ffmpeg(args(false), FFMPEG_TIMEOUT_MS.cover);
}

async function convert(request, response, url) {
  const mode = url.searchParams.get("mode");
  const original = Number(url.searchParams.get("original"));
  const declared = Number(request.headers["content-length"] ?? "0");
  if (!(mode in MODES) || !(declared > 0 && declared <= MAX_INPUT_BYTES))
    return answer(response, 400, "Bad request");
  const folder = await mkdtemp(join(tmpdir(), "copy-"));
  try {
    const input = join(folder, "in.mp4");
    const cover = mode === "cover";
    const output = join(folder, cover ? "out.jpg" : "out.mp4");
    await pipeline(request, createWriteStream(input));
    if ((await stat(input)).size !== declared) return answer(response, 400, "Short body");
    try {
      if (cover) await coverFrame(input, output);
      else if (mode === "clean")
        await ffmpeg([...COMMON, "-i", input, ...MODES.clean, output], FFMPEG_TIMEOUT_MS.clean);
      else
        await ffmpeg(
          [
            ...COMMON,
            "-i",
            input,
            ...videoFilters(mode, input),
            ...encoderSettings(mode, input, declared),
            ...OUTPUT,
            output,
          ],
          FFMPEG_TIMEOUT_MS[mode]
        );
    } catch (error) {
      console.error("copy failed", { mode, error: String(error) });
      return answer(response, 422, "Conversion failed");
    }
    const size = await sizeOf(output);
    // The light copy is never larger than its source; nothing is too large.
    if (mode === "light" && original > 0 && size >= original) return answer(response, 204);
    if (size === 0 || size > (cover ? MAX_COVER_BYTES : MAX_OUTPUT_BYTES))
      return answer(response, 422, "Too large");
    response.writeHead(200, {
      "Content-Type": cover ? "image/jpeg" : "video/mp4",
      "Content-Length": String(size),
    });
    await pipeline(createReadStream(output), response);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://container");
  if (request.method === "GET" && url.pathname === "/health") return answer(response, 200, "ok");
  if (request.method !== "POST" || url.pathname !== "/convert")
    return answer(response, 404, "Not found");
  if (busy) return answer(response, 503, "Busy");
  busy = true;
  convert(request, response, url)
    .catch((error) => {
      console.error("convert failed", String(error));
      if (!response.headersSent) answer(response, 500, "Failed");
      else response.destroy();
    })
    .finally(() => {
      busy = false;
    });
});
// Listens only as the container's program (`node server.mjs`), not when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) server.listen(PORT);
