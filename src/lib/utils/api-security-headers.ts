import { timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";

/**
 * Constant-time Bearer check for internal job routes (`INTERNAL_JOBS_SECRET`),
 * requiring a minimum 32-character secret.
 */
export function hasInternalJobsAccess(
  request: Request,
  secret = process.env.INTERNAL_JOBS_SECRET
): boolean {
  if (!secret || secret.length < 32) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get("authorization") || "");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Baseline security and no-store headers for API routes excluded from the
 * Next.js middleware matcher (`/api/health/*`, `/api/webhooks/*`).
 */
export function excludedApiSecurityHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  if (process.env.NODE_ENV === "production") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload";
  }
  return headers;
}

export function withExcludedApiSecurityHeaders<T extends NextResponse>(response: T): T {
  for (const [name, value] of Object.entries(excludedApiSecurityHeaders())) {
    if (name === "Cache-Control" && response.headers.has("Cache-Control")) continue;
    response.headers.set(name, value);
  }
  return response;
}
