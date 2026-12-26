import { NextResponse } from "next/server";
import crypto from "crypto";
import { excludedApiSecurityHeaders } from "@/lib/utils/api-security-headers";

/**
 * GET /api/health/storage
 *
 * Diagnostic endpoint to check R2 configuration in the Worker runtime.
 * Returns information about which access paths are available.
 * Protected by a dedicated bearer token (HEALTH_DIAGNOSTIC_TOKEN) to avoid
 * leaking internal details. The endpoint is disabled (404) when the token
 * is not configured.
 */
export async function GET(request: Request) {
  const headers = excludedApiSecurityHeaders();
  // Only allow if correct diagnostic token is present
  const expectedToken = process.env.HEALTH_DIAGNOSTIC_TOKEN;
  if (!expectedToken || expectedToken.length < 32) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const providedToken = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : "";

  // Timing-safe comparison to prevent token guessing via timing attacks
  let authorized = false;
  try {
    authorized =
      providedToken.length > 0 &&
      crypto.timingSafeEqual(Buffer.from(providedToken), Buffer.from(expectedToken));
  } catch {
    // timingSafeEqual throws if buffers have different lengths
    authorized = false;
  }

  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  // Only report configuration presence. This GET must not write test objects
  // or serialise Worker bindings, bucket names or upstream errors.
  return NextResponse.json(
    {
      timestamp: new Date().toISOString(),
      processEnv: {
        hasAccountId: Boolean(process.env.R2_ACCOUNT_ID),
        hasAccessKey: Boolean(process.env.R2_ACCESS_KEY_ID),
        hasSecretKey: Boolean(process.env.R2_SECRET_ACCESS_KEY),
      },
      privateBucketConfigured: Boolean(process.env.R2_PRIVATE_BUCKET),
      publicBucketConfigured: Boolean(process.env.R2_PUBLIC_BUCKET),
    },
    { status: 200, headers }
  );
}
