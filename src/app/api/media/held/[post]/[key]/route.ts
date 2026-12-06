import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readHeldVideos } from "@/lib/foundation/held-videos";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { resolveByteRange } from "@/lib/media/byte-range";
import { privateBucket } from "@/lib/services/bucket-names";
import { getR2ObjectSize, getR2ObjectStream } from "@/lib/services/storage";
import { mediaBaseUrl } from "@/lib/utils/media-url";
import { checkLocalRateLimit, getClientIp } from "@/lib/utils/rate-limit";

/**
 * GET /api/media/held/<post id>/<video key uuid>
 *
 * A video kept private until the server converts it
 * (src/lib/foundation/held-videos.ts), played from the private bucket to the
 * post's owner or to staff who can view the review queues, and to nobody else
 * (api.held_videos decides). A withheld video (its post taken down by staff,
 * its files private until the hold is released) plays the same way for the
 * appeal (api.withheld_videos decides). Never cached (private, no-store); Range requests
 * are answered so phones can seek. A video that is no longer held (converted
 * meanwhile), or whose private file is gone, is sent to its public address,
 * which serves only public files.
 */
const NO_STORE = { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" };
const params = z.strictObject({ post: z.uuid(), key: z.uuid() });

function refuse(status: number) {
  return NextResponse.json(
    { error: status === 404 ? "Not found" : "Video unavailable" },
    { status, headers: NO_STORE }
  );
}

/** The video's public address (the media host serves only public files). */
function publicAddress(objectKey: string) {
  return NextResponse.redirect(`${mediaBaseUrl()}/${objectKey}`, {
    status: 302,
    headers: NO_STORE,
  });
}

export async function GET(
  request: NextRequest,
  { params: input }: { params: Promise<{ post: string; key: string }> }
) {
  const parsed = params.safeParse(await input);
  if (!parsed.success) return refuse(404);
  const limit = checkLocalRateLimit(getClientIp(request), "media:held", 120);
  if (limit.limited) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfter ?? 60) } }
    );
  }
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch {
    return refuse(503);
  }
  try {
    const api = await context.authenticate();
    const post = parsed.data.post.toLowerCase();
    const objectKey = `media/${parsed.data.key.toLowerCase()}`;
    const held = await readHeldVideos(api, [post]);
    if (!held.get(post)?.some((video) => video.objectKey === objectKey))
      return context.respond(publicAddress(objectKey));
    const bucket = privateBucket();
    const rangeHeader = request.headers.get("range");
    if (!rangeHeader) {
      const file = await getR2ObjectStream(bucket, objectKey);
      if (!file) return context.respond(publicAddress(objectKey));
      return context.respond(
        new NextResponse(file.body, {
          status: 200,
          headers: {
            ...NO_STORE,
            // As stored: video/mp4, or video/quicktime for a MOV.
            "Content-Type":
              file.contentType === "video/quicktime" ? "video/quicktime" : "video/mp4",
            "Accept-Ranges": "bytes",
            "Content-Length": String(file.size),
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          },
        })
      );
    }
    const size = await getR2ObjectSize(bucket, objectKey);
    if (size === null) return context.respond(publicAddress(objectKey));
    const range = resolveByteRange(rangeHeader, size);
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
    if (!file) return context.respond(publicAddress(objectKey));
    return context.respond(
      new NextResponse(file.body, {
        status: partial ? 206 : 200,
        headers: {
          ...NO_STORE,
          // As stored: video/mp4, or video/quicktime for a MOV.
          "Content-Type": file.contentType === "video/quicktime" ? "video/quicktime" : "video/mp4",
          "Accept-Ranges": "bytes",
          "Content-Length": String(partial ? partial.length : size),
          ...(partial ? { "Content-Range": `bytes ${partial.start}-${partial.end}/${size}` } : {}),
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      })
    );
  } catch (error) {
    return context.respond(refuse(error instanceof FoundationSessionError ? 401 : 503));
  }
}
