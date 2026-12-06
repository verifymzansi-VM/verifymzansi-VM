import { NextResponse, type NextRequest } from "next/server";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import {
  uploadFoundationMedia,
  FoundationMediaError,
  IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE,
  type FoundationUploadedMedia,
  type UploadFile,
} from "@/lib/foundation/media-upload";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";
import { readVideoReport, type VideoReport } from "@/lib/media/video-rule";
import { enforceMutationRequest } from "@/lib/utils/mutation-guard";
import { createLogger } from "@/lib/utils/logger";
import { checkRateLimit, getClientRateLimitIdentity } from "@/lib/utils/rate-limit";
import {
  readBoundedRequestBytes,
  readBoundedRequestFormData,
  RequestBodyTooLargeError,
} from "@/lib/utils/request-body";
const log = createLogger("FoundationMediaUpload");

/**
 * Per-isolate in-flight raw video byte budget (75 MB inside Cloudflare
 * Workers' 128 MB isolate limit). When concurrent large video uploads would
 * exceed safe headroom, the isolate sheds the extra upload cleanly with 503 +
 * Retry-After before reading the body, keeping live page traffic healthy.
 */
const MAX_ISOLATE_VIDEO_UPLOAD_BYTES = 75 * 1024 * 1024;
let inFlightVideoUploadBytes = 0;

function parseDeclaredUploadBytes(header: string | null): number {
  if (!header) return MAX_VIDEO_UPLOAD_BYTES;
  const parsed = Number(header.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return MAX_VIDEO_UPLOAD_BYTES;
  return Math.min(Math.ceil(parsed), MAX_VIDEO_UPLOAD_BYTES);
}

/** Test helper to inspect or reset per-isolate upload memory tracking. */
export function resetIsolateVideoUploadBudgetForTests(): void {
  inFlightVideoUploadBytes = 0;
}

export async function uploadFoundationMediaRequest(request: NextRequest) {
  const blocked = enforceMutationRequest(request, log);
  if (blocked) return blocked;
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch {
    return NextResponse.json(
      { error: "Media upload is temporarily unavailable" },
      {
        status: 503,
        headers: { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" },
      }
    );
  }
  try {
    const limit = await checkRateLimit({
      key: getClientRateLimitIdentity(request).key,
      action: "media:upload",
      degradedMode: "block",
    });
    if (limit.limited)
      return context.respond(
        NextResponse.json(
          { error: "Upload protection unavailable or rate limit exceeded" },
          { status: limit.degraded ? 503 : 429 }
        )
      );
    const caller = await context.authenticateCaller();
    let files: UploadFile[];
    let videoReport: VideoReport | undefined;
    let reservedVideoBytes = 0;
    const rawContentType = request.headers.get("content-type");
    const bodyType = rawContentType?.split(";")[0]?.trim().toLowerCase() ?? "";
    const rawContentLength = request.headers.get("content-length");
    const declaredHeaderBytes = rawContentLength ? Number(rawContentLength.trim()) : NaN;
    const exceedsSingleUploadLimit =
      Number.isFinite(declaredHeaderBytes) && declaredHeaderBytes > MAX_VIDEO_UPLOAD_BYTES;
    if ((bodyType === "video/mp4" || bodyType === "video/quicktime") && !exceedsSingleUploadLimit) {
      const declared = parseDeclaredUploadBytes(rawContentLength);
      if (
        inFlightVideoUploadBytes > 0 &&
        inFlightVideoUploadBytes + declared > MAX_ISOLATE_VIDEO_UPLOAD_BYTES
      ) {
        void request.body?.cancel().catch(() => {
          // Not awaited; the request is refused below either way.
        });
        return context.respond(
          NextResponse.json(
            { error: "Upload server is busy. Please try again in a moment." },
            {
              status: 503,
              headers: { "Retry-After": "2" },
            }
          )
        );
      }
      reservedVideoBytes = declared;
      inFlightVideoUploadBytes += reservedVideoBytes;
    }
    try {
      if (bodyType === "video/mp4" || bodyType === "video/quicktime") {
        // A video (an MP4, or a MOV the phone could not convert) is sent as the
        // whole body (server-media-upload.ts), so its bytes are read once into
        // one buffer; with its report in headers.
        const bytes = await readBoundedRequestBytes(request, MAX_VIDEO_UPLOAD_BYTES);
        files = [{ type: bodyType, size: bytes.length, bytes }];
        videoReport = readVideoReport(request.headers);
      } else {
        const form = await readBoundedRequestFormData(request, MAX_VIDEO_UPLOAD_BYTES + 1048576);
        files = form
          .getAll("files")
          .filter((value): value is File => value instanceof File && value.size > 0);
      }
      if (!files.length || files.length > 10)
        return context.respond(
          NextResponse.json({ error: "Choose one to ten media files" }, { status: 400 })
        );
      const objects: FoundationUploadedMedia[] = [];
      const errors: string[] = [];
      let status = 400;
      for (const file of files) {
        try {
          objects.push(
            await uploadFoundationMedia(
              caller.api,
              createFoundationServiceApi(),
              file,
              undefined,
              process.env,
              videoReport
            )
          );
        } catch (error) {
          status = error instanceof FoundationMediaError ? error.status : 503;
          errors.push(
            error instanceof FoundationMediaError && error.reason === "images_allowance_exhausted"
              ? IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE
              : error instanceof FoundationMediaError && error.detail
                ? error.detail
                : "A file could not be uploaded. Check the format and storage allowance."
          );
        }
      }
      return context.respond(
        NextResponse.json(
          {
            success: !errors.length,
            urls: objects.map((item) => item.url),
            objects,
            ...(errors.length ? { errors } : {}),
          },
          { status: errors.length ? (objects.length ? 207 : status) : 200 }
        )
      );
    } finally {
      if (reservedVideoBytes > 0) {
        inFlightVideoUploadBytes = Math.max(0, inFlightVideoUploadBytes - reservedVideoBytes);
      }
    }
  } catch (error) {
    const status =
      error instanceof FoundationSessionError
        ? error.status
        : error instanceof RequestBodyTooLargeError
          ? 413
          : 503;
    return context.respond(
      NextResponse.json(
        {
          error: status === 401 ? "Sign in to upload media" : "Media upload could not be completed",
        },
        { status }
      )
    );
  }
}
