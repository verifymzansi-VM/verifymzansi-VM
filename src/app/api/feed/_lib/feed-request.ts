import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { checkPublicReadLimit } from "@/lib/utils/rate-limit";

/** Error or private responses: never cached anywhere. */
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

/** Public anonymous feed responses: short-lived browser + CDN edge cache. */
export const PUBLIC_FEED_CACHE = {
  "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
};

export function feedError(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_NO_STORE });
}

/**
 * Shared front door for the viewer's read endpoints: a rate limit. The posts
 * themselves come from the foundation's public reads.
 */
export function openFeedRequest(request: NextRequest, action: string, maxPerMinute: number) {
  const limit = checkPublicReadLimit(request, action, maxPerMinute);
  return limit.limited ? feedError(429, "Too many requests") : null;
}
