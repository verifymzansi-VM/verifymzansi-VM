#!/usr/bin/env node
// Load test for the video upload server path (video plan; launch checklist
// item 86, finding 239): how much memory a 50 MB video upload holds on the
// server, and how long the server's own work takes, for the multipart form the
// site used before and for the video sent as the whole request body.
//
// Each run streams a 50 MiB MP4 (the largest stored file: a real H.264/AAC
// sample from the keep-rule fixtures with a filler box after it) into a
// Request in 64 KiB chunks, as the network delivers it, then runs the real
// server code: reading the body, the header and keep-rule checks (in log mode,
// as the filler lifts the bitrate), the location scrub, the digest and the
// storage write
// (src/lib/foundation/media-upload.ts). The database calls and the storage
// bucket are local stand-ins, so nothing leaves this machine. Memory is the
// peak of Node's ArrayBuffer memory above the level before the run, sampled
// every millisecond: every copy of the file shows there.
//
//   node --conditions=react-server --expose-gc --import tsx scripts/load-test-video-upload.mjs
//   ... --runs 3 --concurrent 2
//
// It measures this machine's Node, not a Cloudflare Worker (128 MB of memory
// in total); the live 50 MB test is done on the site itself.
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import {
  readBoundedRequestBytes,
  readBoundedRequestFormData,
} from "../src/lib/utils/request-body.ts";
import { uploadFoundationMedia } from "../src/lib/foundation/media-upload.ts";

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    concurrent: { type: "string", default: "2" },
  },
});
const RUNS = Number(values.runs);
const CONCURRENT = Number(values.concurrent);
const SIZE = 52_428_800;
const CHUNK = 64 * 1024;
const MB = 1024 * 1024;
if (typeof globalThis.gc !== "function") throw new Error("Run with --expose-gc");

// The storage bucket: the server's write is counted and kept nowhere.
let stored = 0;
globalThis.env = {
  PUBLIC_BUCKET: {
    put: async (_key, body) => ((stored += body.byteLength), {}),
    get: async () => null,
    head: async () => null,
    delete: async () => {},
  },
};
let next = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`;
const api = {
  rpc: async (_name, args) => ({
    data: {
      object_id: uuid(),
      object_key: `media/${uuid()}`,
      max_bytes: args.p_bytes,
      state: "intent",
      kind: args.p_kind,
      width: null,
      height: null,
      sha256: null,
      size_bytes: null,
      mime: null,
    },
    error: null,
  }),
};
const service = {
  rpc: async (_name, args) => ({
    data: { object_id: args.p_object_id, state: "ready" },
    error: null,
  }),
};

const sample = readFileSync(
  "src/lib/media/__fixtures__/video-rule/pass-720x1280-high-30fps-aac.mp4"
);
const video = new Uint8Array(SIZE);
video.set(sample);
// A "free" box fills the rest, as a phone's padding would.
new DataView(video.buffer).setUint32(sample.length, SIZE - sample.length);
video.set([0x66, 0x72, 0x65, 0x65], sample.length + 4);
/** The keep rule logs instead of refusing: the filler lifts the average bitrate. */
const environment = { VIDEO_UPLOAD_RULE: "log" };

/** The network: the body arrives in 64 KiB pieces (views of one source buffer). */
function streamOf(parts) {
  let part = 0;
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      while (part < parts.length && offset >= parts[part].length) {
        part++;
        offset = 0;
      }
      if (part >= parts.length) return controller.close();
      const end = Math.min(offset + CHUNK, parts[part].length);
      controller.enqueue(parts[part].subarray(offset, end));
      offset = end;
    },
  });
}
const encoder = new TextEncoder();
const boundary = "----vmloadtest";
const multipartParts = [
  encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="clip.mp4"\r\nContent-Type: video/mp4\r\n\r\n`
  ),
  video,
  encoder.encode(`\r\n--${boundary}--\r\n`),
];
const multipartLength = multipartParts.reduce((sum, part) => sum + part.length, 0);

const request = (body, headers) =>
  new Request("https://verifymzansi.test/api/media/upload", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  });

const modes = {
  /** Before: a multipart form, parsed, then the file copied into a buffer. */
  async multipart() {
    const form = await readBoundedRequestFormData(
      request(streamOf(multipartParts), {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "content-length": String(multipartLength),
      }),
      SIZE + MB
    );
    return uploadFoundationMedia(api, service, form.get("files"), undefined, environment);
  },
  /** Now: the video is the whole body, read once into one buffer. */
  async raw() {
    const bytes = await readBoundedRequestBytes(
      request(streamOf([video]), { "content-type": "video/mp4", "content-length": String(SIZE) }),
      SIZE
    );
    return uploadFoundationMedia(
      api,
      service,
      { type: "video/mp4", size: SIZE, bytes },
      undefined,
      environment
    );
  },
};

async function measure(mode) {
  globalThis.gc();
  await new Promise((resolve) => setTimeout(resolve, 50));
  globalThis.gc();
  const base = process.memoryUsage();
  let peakBuffers = 0;
  let peakRss = 0;
  const sample = () => {
    const now = process.memoryUsage();
    peakBuffers = Math.max(peakBuffers, now.arrayBuffers - base.arrayBuffers);
    peakRss = Math.max(peakRss, now.rss - base.rss);
  };
  const timer = setInterval(sample, 1);
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: CONCURRENT }, () => modes[mode]()));
  const ms = performance.now() - started;
  sample();
  clearInterval(timer);
  if (results.some((result) => result.kind !== "video")) throw new Error("Upload failed");
  return { peakBuffers, peakRss, ms };
}

const round = (value) => Math.round(value * 10) / 10;
console.log(
  `Video upload load test: ${CONCURRENT} x 50 MiB at once, ${RUNS} runs per path, Node ${process.version}`
);
const summary = {};
for (const mode of Object.keys(modes)) {
  const rows = [];
  for (let run = 0; run < RUNS; run++) rows.push(await measure(mode));
  const worst = (key) => Math.max(...rows.map((row) => row[key]));
  summary[mode] = {
    peakArrayBuffersMB: round(worst("peakBuffers") / MB),
    perUploadMB: round(worst("peakBuffers") / MB / CONCURRENT),
    peakRssMB: round(worst("peakRss") / MB),
    slowestMs: Math.round(worst("ms")),
  };
  console.log(
    `${mode.padEnd(9)} peak buffers ${summary[mode].peakArrayBuffersMB} MB (${summary[mode].perUploadMB} MB per upload), ` +
      `peak RSS +${summary[mode].peakRssMB} MB, slowest ${summary[mode].slowestMs} ms`
  );
}
console.log(`Stored ${round(stored / MB)} MB in all.`);
console.log(JSON.stringify(summary));
