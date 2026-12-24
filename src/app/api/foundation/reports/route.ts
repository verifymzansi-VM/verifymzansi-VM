import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { enforceMutationRequest } from "@/lib/utils/mutation-guard";
import { verifyPublicTurnstile } from "@/lib/utils/public-mutation-route";
import { parseJsonRequest } from "@/lib/utils/api";
import { checkRateLimit, getClientIp, getClientRateLimitIdentity } from "@/lib/utils/rate-limit";
import { createLogger } from "@/lib/utils/logger";
const log = createLogger("FoundationReport");
const headers = { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" };
const bodySchema = z.strictObject({
  targetId: z.uuid(),
  targetType: z.enum(["listing", "business", "promotion"]),
  reason: z.enum([
    "scam",
    "misleading",
    "expired",
    "fake_listing",
    "prohibited_item",
    "harassment",
    "impersonation",
    "spam",
    "other",
  ]),
  description: z.string().trim().min(10).max(2000),
  turnstileToken: z.string().min(1).max(4096),
});
export async function POST(request: NextRequest) {
  const blocked = enforceMutationRequest(request, log);
  if (blocked) return blocked;
  const input = bodySchema.safeParse(await parseJsonRequest(request, { maxBytes: 12288 }));
  if (!input.success)
    return NextResponse.json(
      { error: "Choose a report reason and describe the issue" },
      { status: 400, headers }
    );
  const captcha = await verifyPublicTurnstile(request, input.data.turnstileToken, log);
  if (captcha) return captcha;
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch {
    return NextResponse.json(
      { error: "Reporting is temporarily unavailable" },
      { status: 503, headers }
    );
  }
  try {
    // Signed-out reports have only the address ceiling: many people share one
    // mobile network address, and every report already passed the robot check.
    const refused = async (key: string, action: string) => {
      const limit = await checkRateLimit({ key, action, degradedMode: "block" });
      return limit.degraded || limit.limited
        ? NextResponse.json(
            {
              error: limit.degraded
                ? "Reports are not available right now. Please try again in a few minutes."
                : "Too many reports in a short time. Please try again later.",
            },
            { status: limit.degraded ? 503 : 429, headers }
          )
        : null;
    };
    const address = await refused(
      getClientRateLimitIdentity(request).key,
      "reports:create:address"
    );
    if (address) return context.respond(address);
    let actor: string | null = null;
    try {
      actor = (await context.authenticateCaller()).accountId;
    } catch (error) {
      if (!(error instanceof FoundationSessionError) || error.status === 503) throw error;
    }
    const own = actor ? await refused(actor, "reports:create") : null;
    if (own) return context.respond(own);
    const secret = process.env.IP_HASH_SECRET;
    if (!secret || secret.length < 32) throw new Error();
    const result = await createFoundationServiceApi().rpc("submit_frontend_report", {
      p_post_id: input.data.targetId,
      p_kind: input.data.targetType,
      p_reason: input.data.reason,
      p_description: input.data.description,
      p_reporter_ip_hmac: createHmac("sha256", secret)
        .update(`report/v1:${getClientIp(request) || "unknown"}`)
        .digest("base64url"),
      ...(actor ? { p_reporter_id: actor } : {}),
    });
    if (result.error)
      return context.respond(
        NextResponse.json(
          {
            error:
              result.error.code === "PT409"
                ? "You have already reported this post. Staff will review it."
                : "This post could not be reported. Check that it is still public and does not belong to you.",
          },
          {
            status:
              result.error.code === "42501"
                ? 403
                : result.error.code === "PT409"
                  ? 409
                  : result.error.code === "22023"
                    ? 400
                    : 503,
            headers,
          }
        )
      );
    z.strictObject({ id: z.uuid(), status: z.literal("open") }).parse(result.data);
    return context.respond(NextResponse.json({ success: true }, { headers }));
  } catch {
    return context.respond(
      NextResponse.json(
        { error: "Your report could not be confirmed. Please try again shortly." },
        { status: 503, headers }
      )
    );
  }
}
