import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { readFoundationAccountContext } from "@/lib/foundation/account-context";
import { resolveOwnedMedia } from "@/lib/foundation/owned-media";
import { foundationMediaUrl } from "@/lib/foundation/public-media-url";
import { checkRateLimit, getClientRateLimitIdentity } from "@/lib/utils/rate-limit";
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let context: ReturnType<typeof createFoundationRouteContext> | undefined;
  const unavailable = () =>
    NextResponse.json(
      { error: "Avatar unavailable" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } }
    );
  try {
    const id = z
      .uuid()
      .parse((await params).id)
      .toLowerCase();
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
    const limit = await checkRateLimit({
      key: getClientRateLimitIdentity(request).key,
      action: "profile:avatar:read:address",
      degradedMode: "open",
    });
    if (limit.limited) return context.respond(unavailable());
    const caller = await context.authenticateCaller(),
      api = caller.api,
      own = await checkRateLimit({
        key: caller.accountId,
        action: "profile:avatar:read",
        degradedMode: "open",
      });
    if (own.limited) return context.respond(unavailable());
    const account = caller.account ?? (await readFoundationAccountContext(api));
    if (account.profile.avatar_object_id !== id) return context.respond(unavailable());
    const resolved = await resolveOwnedMedia(api, { ids: [id] });
    const avatar = resolved.find((m) => m.object_id === id && m.kind === "image");
    const url = avatar && foundationMediaUrl(avatar.object_key);
    if (!url) return context.respond(unavailable());
    const response = await context.respond(NextResponse.redirect(url, 302));
    // The id changes whenever the photo changes, so the browser may keep this
    // redirect briefly (never a shared cache). Not when it refreshes the session.
    if (!response.headers.has("set-cookie")) {
      response.headers.set("Cache-Control", "private, max-age=300");
      response.headers.delete("Expires");
      response.headers.delete("Pragma");
    }
    return response;
  } catch {
    return context ? context.respond(unavailable()) : unavailable();
  }
}
