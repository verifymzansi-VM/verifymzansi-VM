import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import {
  claimVideoCopyJobs,
  finishVideoCopies,
  storeVideoCopy,
  VIDEO_COPY_JOBS_PER_RUN,
} from "@/lib/foundation/video-copy-jobs";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";

/**
 * The video copies job (video plan, phase 3), called only by the video copies
 * Worker (workers/video-copies.ts) with the scoped job secret:
 * - POST {"action":"claim","limit":1}: a video to copy;
 * - PUT ?object=<id>&token=<claim token>&copy=light|hd&original=<bytes>: one
 *   copy's MP4 bytes, stored only while that claim is live;
 * - POST {"action":"finish",...,"outcome":"done"|"busy"|"failed"}: ends the claim.
 */
const NO_STORE = { "Cache-Control": "private, no-store" };
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("claim"),
    limit: z.number().int().min(1).max(VIDEO_COPY_JOBS_PER_RUN),
  }),
  z.strictObject({
    action: z.literal("finish"),
    objectId: z.uuid(),
    claimToken: z.uuid(),
    light: z.boolean(),
    hd: z.boolean(),
    outcome: z.enum(["done", "busy", "failed"]),
  }),
]);
const upload = z.strictObject({
  object: z.uuid(),
  token: z.uuid(),
  copy: z.enum(["light", "hd"]),
  original: z.coerce.number().int().positive().max(MAX_VIDEO_UPLOAD_BYTES),
});

function authorized(request: Request) {
  const key = process.env.INTERNAL_JOBS_SECRET;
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
    input = command.parse(await request.json());
  } catch {
    return reply({ error: "Invalid request" }, 400);
  }
  try {
    const service = createFoundationServiceApi();
    if (input.action === "claim")
      return reply({ jobs: await claimVideoCopyJobs(service, input.limit) });
    return reply({ result: await finishVideoCopies(service, input) });
  } catch {
    return reply({ error: "Video copies job could not be completed" }, 503);
  }
}

export async function PUT(request: Request) {
  if (!authorized(request)) return reply({ error: "Unauthorized" }, 401);
  const query = upload.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!query.success || !(declared > 0 && declared <= MAX_VIDEO_UPLOAD_BYTES))
    return reply({ error: "Invalid request" }, 400);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length !== declared) return reply({ error: "Invalid request" }, 400);
  try {
    const problem = await storeVideoCopy(
      createFoundationServiceApi(),
      {
        objectId: query.data.object,
        claimToken: query.data.token,
        copy: query.data.copy,
        originalBytes: query.data.original,
      },
      bytes
    );
    if (problem === "claim_gone") return reply({ stored: false, problem }, 409);
    return problem ? reply({ stored: false, problem }, 422) : reply({ stored: true });
  } catch {
    return reply({ error: "Video copy could not be stored" }, 503);
  }
}
