/** @vitest-environment node */
// 50 MB video uploads (launch checklist item 86): a full-size video goes
// through the real upload route, body reader, checks, location scrub, digest
// and storage call (src/lib/services/storage.ts, the S3 path production uses:
// wrangler.toml has no R2 bindings) into a stand-in for R2 that reads the
// body slowly. Only the session, rate limit, database calls and R2 itself are
// stand-ins; nothing leaves this machine. This is Node, not a Cloudflare
// Worker: a real phone on the live site proves the network and the Worker's
// 128 MB.
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { S3Client, type PutObjectCommand } from "@aws-sdk/client-s3";
import { syntheticMp4 } from "@/test/synthetic-video";
import { uploadFoundationMediaRequest } from "./foundation";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { checkRateLimit } from "@/lib/utils/rate-limit";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";

vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("@/lib/foundation/service-api", () => ({ createFoundationServiceApi: () => service }));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture-ip" }),
}));

const SIZE = MAX_VIDEO_UPLOAD_BYTES;
const MiB = 1024 * 1024;
const csrf = "c".repeat(64);
const objectId = "00000000-0000-4000-8000-000000000001";
const api = {
  rpc: vi.fn(async (_name: string, args: { p_kind: string; p_bytes: number }) => ({
    data: {
      object_id: objectId,
      object_key: "media/00000000-0000-4000-8000-000000000002",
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
  })),
};
const service = {
  rpc: vi.fn(async (_name: string, args: { p_object_id: string }) => ({
    data: { object_id: args.p_object_id, state: "ready" },
    error: null,
  })),
};

/** A 119 s web-ready MP4 of exactly `size` bytes (3.5 Mbps: inside the keep rule). */
function video(size: number): Uint8Array {
  const base = syntheticMp4(119, { faststart: true }).length - 64;
  return syntheticMp4(119, { faststart: true, padding: size - base });
}
/** The phone's upload: 64 KiB views of one buffer, as the network delivers it. */
function videoRequest(bytes: Uint8Array, declareLength = true) {
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + 64 * 1024));
      offset += 64 * 1024;
    },
  });
  return new NextRequest("https://verifymzansi.com/api/media/upload", {
    method: "POST",
    body,
    duplex: "half",
    headers: {
      origin: "https://verifymzansi.com",
      cookie: `vm_csrf=${csrf}`,
      "x-csrf-token": csrf,
      "content-type": "video/mp4",
      ...(declareLength ? { "content-length": String(bytes.length) } : {}),
    },
  } as ConstructorParameters<typeof NextRequest>[1]);
}

/** R2's side of each write: how many bytes it read, and the deadline it was given. */
let received: number[];
let deadlines: number[];
/** Storage deadlines (2 minutes or more) run 50 ms long instead, for the stalled write. */
let shortDeadlines: boolean;
/** R2 reads the body 1 MiB at a time, `pauseMs` apart; a stalled R2 never answers. */
function slowR2(pauseMs: number | "stalled") {
  return vi.spyOn(S3Client.prototype, "send").mockImplementation((async (
    command: PutObjectCommand,
    options?: { abortSignal?: AbortSignal }
  ) => {
    const signal = options!.abortSignal!;
    const body = command.input.Body as Uint8Array;
    let read = 0;
    while (read < body.length) {
      if (signal.aborted) throw signal.reason;
      if (pauseMs === "stalled") {
        await new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true })
        );
      }
      read += body.subarray(read, read + MiB).length;
      await sleep(pauseMs as number);
    }
    received.push(read);
    return {};
  }) as never);
}

/** Runs the upload while sampling Node's ArrayBuffer memory every millisecond. */
async function upload(request: NextRequest) {
  const base = process.memoryUsage().arrayBuffers;
  let peak = 0;
  const sample = () => (peak = Math.max(peak, process.memoryUsage().arrayBuffers - base));
  const timer = setInterval(sample, 1);
  const started = performance.now();
  try {
    const response = (await uploadFoundationMediaRequest(request)) as NextResponse;
    sample();
    return {
      status: response.status,
      body: await response.json(),
      peakMiB: Math.round((peak / MiB) * 10) / 10,
      seconds: Math.round(performance.now() - started) / 1000,
    };
  } finally {
    clearInterval(timer);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  received = [];
  deadlines = [];
  shortDeadlines = false;
  vi.stubEnv("R2_ACCOUNT_ID", "local-test-account");
  vi.stubEnv("R2_ACCESS_KEY_ID", "local-test-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "local-test-secret");
  vi.stubEnv("VIDEO_UPLOAD_RULE", "convert");
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false });
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticateCaller: async () => ({ accountId: objectId, api }),
    respond: async (response: NextResponse) => response,
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
  // Every deadline is recorded as the code sets it.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    deadlines.push(ms);
    return timeout(shortDeadlines && ms >= 120_000 ? 50 : ms);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("50 MB video upload through the real route", () => {
  it("stores a 50 MiB video into a slow R2 holding one copy of the file", async () => {
    slowR2(20);
    const bytes = video(SIZE);
    expect(bytes.length).toBe(52_428_800);
    const result = await upload(videoRequest(bytes));
    // The measurement, printed for the record (Node ArrayBuffer memory above the start).
    console.warn("50 MiB upload", { peakMiB: result.peakMiB, seconds: result.seconds });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, objects: [{ kind: "video" }] });
    // R2 read every byte, and the write got 9 minutes (2 min + 1 s per 125 KB).
    expect(received).toEqual([SIZE]);
    expect(deadlines).toContain(540_000);
    expect(service.rpc).toHaveBeenCalledWith(
      "complete_frontend_video_upload",
      expect.objectContaining({ p_size: SIZE, p_duration_ms: 119_000 })
    );
    // The server reads the body into one buffer of the file's size (the checks,
    // scrub and digest need the whole file before storage is reserved) and
    // hands that same buffer to R2: one copy, never two or three.
    expect(result.peakMiB).toBeGreaterThanOrEqual(45);
    expect(result.peakMiB).toBeLessThan(75);
  }, 60_000);

  it.each([
    ["with its length declared", true],
    ["sent without a length", false],
  ])(
    "refuses one byte over 50 MiB %s, before storage or the database",
    async (_l, declared) => {
      const send = slowR2(0);
      const result = await upload(videoRequest(video(SIZE + 1), declared));
      expect(result.status).toBe(413);
      expect(result.body).toEqual({ error: "Media upload could not be completed" });
      expect(api.rpc).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
    60_000
  );

  it("ends a stalled storage write with the try-again message, not the format one", async () => {
    slowR2("stalled");
    shortDeadlines = true;
    const result = await upload(videoRequest(video(SIZE)));
    expect(result.status).toBe(503);
    expect(result.body.errors).toEqual([
      "The upload took too long. Try again on a stronger connection.",
    ]);
    expect(JSON.stringify(result.body)).not.toMatch(/format/i);
    expect(deadlines).toContain(540_000);
    expect(received).toEqual([]);
    // The upload is not completed; its reservation stays for the retry.
    expect(service.rpc).not.toHaveBeenCalled();
  }, 60_000);
});
