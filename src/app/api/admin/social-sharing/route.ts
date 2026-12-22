import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import {
  changeSocialSharePosting,
  socialSharePostingRefusal,
} from "@/lib/foundation/social-share-postings";
import { createFoundationPublicApi } from "@/lib/foundation/public-api";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { readSocialShareKit } from "@/lib/foundation/social-share-kit";
import { readShareablePosts } from "@/lib/foundation/social-share-staff";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { downloadDisposition, requestedDownloadName } from "@/lib/media/download-name";
import { publicBucket } from "@/lib/services/bucket-names";
import { getR2ObjectStream } from "@/lib/services/storage";
import { checkLocalRateLimit, getClientIp } from "@/lib/utils/rate-limit";

const log = createLogger("SocialSharePostings");

/**
 * POST /api/admin/social-sharing { action: "mark" | "clear", postId, platform }
 *
 * Records that staff posted a shared post on one of our social media accounts
 * (Facebook, Instagram, TikTok, YouTube), or took it down. Same-origin, CSRF
 * and a per-client rate limit (handleFoundationOwnerRoute); the database
 * checks the caller holds social:share (admins, with an authenticator code
 * from the last 12 hours), that a marked post may be shared now, and records
 * who and when.
 */
export async function POST(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "admin:social-sharing",
    mutate: true,
    maxBytes: 1024,
    signInMessage: "Sign in to manage social sharing",
    unavailableMessage: "This could not be saved. Reload the page before trying again.",
    refusal: socialSharePostingRefusal,
    command: changeSocialSharePosting,
  });
}

const noStore = {
  "Cache-Control": "private, no-store",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

function denied(status: number) {
  return NextResponse.json(
    { error: "Download unavailable. Reload Social sharing and check permission." },
    { status, headers: noStore }
  );
}

/**
 * GET /api/admin/social-sharing?post=<id>&file=<media key>
 *
 * Sends one photo or video of a shared post to an admin as an attachment. Every
 * download checks again that the caller holds social:share, that the post may
 * be shared now, and that the file still belongs to it.
 */
export async function GET(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return denied(403);
  const query = request.nextUrl.searchParams;
  const post = z.uuid().safeParse(query.get("post"));
  const key = query.get("file");
  if (!post.success || !key || !/^media\/[0-9a-f-]{36}(?:\.hd\.mp4)?$/.test(key))
    return denied(404);
  if (checkLocalRateLimit(getClientIp(request), "social:download", 60).limited) return denied(429);

  let context: ReturnType<typeof createFoundationRouteContext> | undefined;
  try {
    const connection = readFoundationRuntimeConnection();
    context = createFoundationRouteContext(connection, request);
    const api = await context.authenticate();
    // The database checks social:share, MFA, current consent and live status.
    // Never trust the card or a previously issued link as proof of permission.
    const posts = await readShareablePosts(api);
    if (!posts.shareable.some((item) => item.postId === post.data))
      return context.respond(denied(403));

    // Skip the page's public RPC cache. A post edit may have replaced the file.
    const kit = await readSocialShareKit(createFoundationPublicApi(connection), post.data);
    const item = kit && [...kit.videos, ...kit.photos].find((file) => file.objectKey === key);
    const name = requestedDownloadName(item?.downloadName);
    if (!item || !name) return context.respond(denied(404));

    const file = await getR2ObjectStream(publicBucket(), item.objectKey);
    if (!file) return context.respond(denied(404));
    const type = file.contentType?.split(";")[0].trim().toLowerCase() ?? "";
    const disposition = downloadDisposition(name, type);
    if (
      !disposition ||
      !type.startsWith(item.kind === "video" ? "video/" : "image/") ||
      !file.size
    ) {
      await file.body.cancel();
      return context.respond(denied(404));
    }
    return context.respond(
      new NextResponse(file.body, {
        headers: {
          ...noStore,
          "Content-Type": type,
          "Content-Length": String(file.size),
          "Content-Disposition": disposition,
        },
      })
    );
  } catch (error) {
    const status =
      error instanceof FoundationSessionError || error instanceof FoundationStaffCommandError
        ? error.status
        : 503;
    return context ? context.respond(denied(status)) : denied(status);
  }
}
