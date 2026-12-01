import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readHeldVideos } from "@/lib/foundation/held-videos";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { resolveByteRange } from "@/lib/media/byte-range";
import { getR2ObjectSize, getR2ObjectStream } from "@/lib/services/storage";

/**
 * GET /api/media/held/<post id>/<video key uuid>
 *
 * A video the server still converts (src/lib/foundation/held-videos.ts),
 * played from the private bucket to the post's owner or to staff who
 * moderate posts, and to nobody else (api.held_videos decides). Never cached
 * (private, no-store); Range requests are answered so phones can seek.
 */
const NO_STORE = { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" };
const params = z.strictObject({ post: z.uuid(), key: z.uuid() });

function refuse(status: number) {
  return NextResponse.json(
    { error: status === 404 ? "Not found" : "Video unavailable" },
    { status, headers: NO_STORE }
  );
}

export async function GET(
  request: NextRequest,
  { params: input }: { params: Promise<{ post: string; key: string }> }
) {
  const parsed = params.safeParse(await input);
  if (!parsed.success) return refuse(404);
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch {
    return refuse(503);
  }
  try {
    const api = await context.authenticate();
    const objectKey = `media/${parsed.data.key.toLowerCase()}`;
    const held = await readHeldVideos(api, [parsed.data.post.toLowerCase()]);
    if (!held.get(parsed.data.post.toLowerCase())?.some((video) => video.objectKey === objectKey))
      return context.respond(refuse(404));
    const bucket = process.env.R2_PRIVATE_BUCKET || "verifymzansi-private";
    const size = await getR2ObjectSize(bucket, objectKey);
    if (size === null) return context.respond(refuse(404));
    const range = resolveByteRange(request.headers.get("range"), size);
    if (range.type === "unsatisfiable")
      return context.respond(
        new NextResponse(null, {
          status: 416,
          headers: { ...NO_STORE, "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" },
        })
      );
    const partial = range.type === "partial" ? range : null;
    const file = await getR2ObjectStream(
      bucket,
      objectKey,
      partial ? { offset: partial.start, length: partial.length } : undefined
    );
    if (!file) return context.respond(refuse(404));
    return context.respond(
      new NextResponse(file.body, {
        status: partial ? 206 : 200,
        headers: {
          ...NO_STORE,
          // The held file is the upload as it came: an MP4 or a MOV.
          "Content-Type": "video/mp4",
          "Accept-Ranges": "bytes",
          "Content-Length": String(partial ? partial.length : size),
          ...(partial ? { "Content-Range": `bytes ${partial.start}-${partial.end}/${size}` } : {}),
          "X-Content-Type-Options": "nosniff",
        },
      })
    );
  } catch (error) {
    return context.respond(refuse(error instanceof FoundationSessionError ? 401 : 503));
  }
}
