import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import {
  checkVideoCopiesHealth,
  claimVideoCopyJobs,
  finishVideoCopies,
  moveWithheldVideos,
  openVideoCopySource,
  storeVideoCopy,
  storeVideoCover,
  VIDEO_COPY_JOBS_PER_RUN,
  videoCoverNeeded,
} from "@/lib/foundation/video-copy-jobs";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";
import { reserveIsolateUploadBytes } from "@/lib/media/isolate-upload-budget";
import { createLogger } from "@/lib/utils/logger";
import {
  readBoundedRequestBytes,
  readBoundedRequestText,
  RequestBodyTooLargeError,
} from "@/lib/utils/request-body";

const log = createLogger("VideoCopiesRoute");

/**
 * The video copies job (video plan, phase 3), called only by the video copies
 * Worker (workers/video-copies.ts) with its own secret, VIDEO_COPIES_SECRET
 * (no other job's secret is accepted here; without it every call is refused):
 * - POST {"action":"claim","limit":1}: a video to copy;
 * - POST {"action":"health"}: the copies health count, with an ALERT log line
 *   when videos wait (the Worker asks once an hour, first in its run);
 * - POST {"action":"moves"}: moves the videos of taken-down posts to the
 *   private bucket, and back once their hold is released (each run, before
 *   the claim);
 * - POST {"action":"cover","objectId":...,"claimToken":...}: whether a post
 *   using the video still needs a server-made cover picture (409 when the
 *   claim is gone), asked before the container makes one;
 * - GET ?object=<id>&source=original|played (with X-Video-Claim-Token header;
 *   legacy ?token=<claim token> query parameter accepted during rollout): the
 *   file the container reads, while that claim is live;
 * - PUT ?object=<id>&copy=light|hd|cover&original=<bytes> (with
 *   X-Video-Claim-Token header; legacy ?token=<claim token> query parameter
 *   accepted during rollout): one copy's MP4 bytes (cover: the JPEG cover
 *   picture made from the converted video), stored only while that claim is live;
 * - POST {"action":"finish",...,"outcome":"done"|"busy"|"failed"}: ends the
 *   claim ('busy': try later, no try used, at most 12 times a video).
 */
const NO_STORE = { "Cache-Control": "private, no-store" };
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("claim"),
    limit: z.number().int().min(1).max(VIDEO_COPY_JOBS_PER_RUN),
  }),
  z.strictObject({ action: z.literal("health") }),
  z.strictObject({ action: z.literal("moves") }),
  z.strictObject({ action: z.literal("cover"), objectId: z.uuid(), claimToken: z.uuid() }),
  z.strictObject({
    action: z.literal("finish"),
    objectId: z.uuid(),
    claimToken: z.uuid(),
    light: z.boolean(),
    hd: z.boolean(),
    outcome: z.enum(["done", "busy", "failed"]),
  }),
]);
const VIDEO_CLAIM_TOKEN_HEADER = "x-video-claim-token";

const source = z.strictObject({
  object: z.uuid(),
  token: z.uuid(),
  source: z.enum(["original", "played"]),
});
const upload = z.strictObject({
  object: z.uuid(),
  token: z.uuid(),
  copy: z.enum(["light", "hd", "cover"]),
  original: z.coerce.number().int().positive().max(MAX_VIDEO_UPLOAD_BYTES),
});

function paramsWithClaimToken(request: Request): Record<string, string> | null {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const headerToken = request.headers.get(VIDEO_CLAIM_TOKEN_HEADER)?.trim();
  const queryToken = params.token;
  if (headerToken && queryToken && headerToken !== queryToken) return null;
  const token = headerToken || queryToken;
  return token ? { ...params, token } : params;
}

function authorized(request: Request) {
  const key = process.env.VIDEO_COPIES_SECRET;
  // Never another job's key instead: the job stops, and says so loudly.
  if (!key || key.length < 32)
    log.error("ALERT VIDEO_COPIES_SECRET is not set: video copies refused, no video is converted", {
      alert: "video_copies_secret_missing",
    });
  const supplied = Buffer.from(request.headers.get("authorization") ?? ""),
    expected = Buffer.from(key ? `Bearer ${key}` : "");
  return (
    !!key &&
    key.length >= 32 &&
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!authorized(request)) return reply({ error: "Unauthorized" }, 401);
  let input;
  try {
    const raw = JSON.parse(await readBoundedRequestText(request, 4096)) as unknown;
    input = command.parse(raw);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError)
      return reply({ error: "Payload too large" }, 413);
    return reply({ error: "Invalid request" }, 400);
  }
  try {
    const service = createFoundationServiceApi();
    if (input.action === "claim")
      return reply({ jobs: await claimVideoCopyJobs(service, input.limit) });
    if (input.action === "health") return reply({ health: await checkVideoCopiesHealth(service) });
    if (input.action === "moves") return reply({ moved: await moveWithheldVideos(service) });
    if (input.action === "cover") {
      const needed = await videoCoverNeeded(service, input);
      return needed === "claim_gone" ? reply({ problem: needed }, 409) : reply({ needed }, 200);
    }
    return reply({ result: await finishVideoCopies(service, input) });
  } catch {
    return reply({ error: "Video copies job could not be completed" }, 503);
  }
}

export async function GET(request: Request) {
  if (!authorized(request)) return reply({ error: "Unauthorized" }, 401);
  const params = paramsWithClaimToken(request);
  const query = params ? source.safeParse(params) : { success: false as const };
  if (!query.success) return reply({ error: "Invalid request" }, 400);
  try {
    const file = await openVideoCopySource(createFoundationServiceApi(), {
      objectId: query.data.object,
      claimToken: query.data.token,
      source: query.data.source,
    });
    if (!file) return reply({ error: "Not found" }, 404);
    return new Response(file.body, {
      headers: {
        ...NO_STORE,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.size),
        "X-Video-Size": String(file.size),
      },
    });
  } catch {
    return reply({ error: "Video could not be read" }, 503);
  }
}

export async function PUT(request: Request) {
  if (!authorized(request)) return reply({ error: "Unauthorized" }, 401);
  const params = paramsWithClaimToken(request);
  const query = params ? upload.safeParse(params) : { success: false as const };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!query.success || !(declared > 0 && declared <= MAX_VIDEO_UPLOAD_BYTES))
    return reply({ error: "Invalid request" }, 400);
  const releaseBudget = reserveIsolateUploadBytes(declared);
  if (!releaseBudget) {
    void request.body?.cancel().catch(() => {
      // Not awaited; the request is refused with 503 below either way.
    });
    return NextResponse.json(
      { error: "Upload server is busy. Please try again in a moment." },
      { status: 503, headers: { ...NO_STORE, "Retry-After": "2" } }
    );
  }
  try {
    let bytes: Uint8Array;
    try {
      bytes = await readBoundedRequestBytes(request, MAX_VIDEO_UPLOAD_BYTES);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError)
        return reply({ error: "Payload too large" }, 413);
      return reply({ error: "Invalid request" }, 400);
    }
    if (bytes.length !== declared) return reply({ error: "Invalid request" }, 400);
    try {
      const service = createFoundationServiceApi();
      const { object: objectId, token: claimToken, copy } = query.data;
      const problem =
        copy === "cover"
          ? await storeVideoCover(service, { objectId, claimToken }, bytes)
          : await storeVideoCopy(
              service,
              { objectId, claimToken, copy, originalBytes: query.data.original },
              bytes
            );
      if (problem === "claim_gone") return reply({ stored: false, problem }, 409);
      return problem ? reply({ stored: false, problem }, 422) : reply({ stored: true });
    } catch {
      return reply({ error: "Video copy could not be stored" }, 503);
    }
  } finally {
    releaseBudget();
  }
}
