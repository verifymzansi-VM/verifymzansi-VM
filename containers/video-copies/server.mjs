// The video copies container (video plan, phase 3): FFmpeg behind a tiny HTTP
// server, reached only by its Worker (workers/video-copies.ts), with no
// internet access. One conversion at a time.
//
//   GET  /health                               200 when ready
//   POST /convert?mode=light|hd&original=<n>   body: the original MP4
//     200 with the MP4 copy; 204 when a light copy would not be smaller than
//     the original; 422 when FFmpeg fails; 503 while another runs.
//
// light: short side 540 (never enlarged), H.264 Main ~900 kbps (at most
//        1.2 Mbps), AAC 96 kbps, at most 30 fps, faststart.
// hd:    within 1920x1080 (never enlarged), H.264 High, CRF 23 capped at
//        3 Mbps, AAC 128 kbps, at most 30 fps, faststart: inside the keep
//        rule (src/lib/media/video-rule.ts), 2 minutes under 50 MB.
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const PORT = 8080;
const MAX_INPUT_BYTES = 52_428_800;
const MAX_OUTPUT_BYTES = 52_428_800;
/** A 2-minute video takes a few minutes; anything longer is stuck. Two modes
 * (HD, then light) stay inside the Worker run's 15 minutes. */
const FFMPEG_TIMEOUT_MS = 6 * 60_000;

const COMMON = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"];
// prettier-ignore
const OUTPUT = [
  "-map", "0:v:0", "-map", "0:a:0?",
  "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
  // At most the platform's 2 minutes (120 999 ms) and the stored-file cap.
  "-t", "121", "-fs", "52428800",
  "-pix_fmt", "yuv420p", "-fpsmax", "30",
  "-movflags", "+faststart",
];
// prettier-ignore
const MODES = {
  light: [
    "-vf",
    "scale=w='if(gte(iw,ih),-2,trunc(min(540,iw)/2)*2)':h='if(gte(iw,ih),trunc(min(540,ih)/2)*2,-2)'",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-level:v", "3.1",
    "-b:v", "900k", "-maxrate", "1200k", "-bufsize", "2400k",
    "-c:a", "aac", "-b:a", "96k", "-ac", "2",
  ],
  hd: [
    "-vf",
    "scale=w='min(iw,if(gte(iw,ih),1920,1080))':h='min(ih,if(gte(iw,ih),1080,1920))':force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-level:v", "4.1",
    "-crf", "23", "-maxrate", "3000k", "-bufsize", "6000k",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2",
  ],
};

let busy = false;

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let errors = "";
    child.stderr.on("data", (chunk) => {
      if (errors.length < 2000) errors += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), FFMPEG_TIMEOUT_MS);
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

async function convert(request, response, url) {
  const mode = url.searchParams.get("mode");
  const original = Number(url.searchParams.get("original"));
  const declared = Number(request.headers["content-length"] ?? "0");
  if (!(mode in MODES) || !(declared > 0 && declared <= MAX_INPUT_BYTES))
    return answer(response, 400, "Bad request");
  const folder = await mkdtemp(join(tmpdir(), "copy-"));
  try {
    const input = join(folder, "in.mp4");
    const output = join(folder, "out.mp4");
    await pipeline(request, createWriteStream(input));
    if ((await stat(input)).size !== declared) return answer(response, 400, "Short body");
    try {
      await ffmpeg([...COMMON, "-i", input, ...MODES[mode], ...OUTPUT, output]);
    } catch (error) {
      console.error("copy failed", { mode, error: String(error) });
      return answer(response, 422, "Conversion failed");
    }
    const size = (await stat(output)).size;
    // The light copy is never larger than its original; nothing is too large.
    if (mode === "light" && original > 0 && size >= original) return answer(response, 204);
    if (size > MAX_OUTPUT_BYTES) return answer(response, 422, "Too large");
    response.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": String(size) });
    await pipeline(createReadStream(output), response);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

createServer((request, response) => {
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
}).listen(PORT);
