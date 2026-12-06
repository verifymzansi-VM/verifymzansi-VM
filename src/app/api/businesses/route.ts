import { restoredMarketplaceResponse } from "@/lib/foundation/marketplace-route";
import {
  handleRestoredOwnBusinesses,
  handleRestoredPostMutation,
} from "@/lib/foundation/restored-post-route";
import type { NextRequest } from "next/server";

/**
 * POST /api/businesses
 *
 * Create a new Mzansi Business listing.
 * Requires an authenticated, verified account.
 */
export async function POST(request: NextRequest) {
  return handleRestoredPostMutation(request, "businesses");
}

/**
 * GET /api/businesses
 *
 * List live businesses with optional filters.
 * Public endpoint — no auth required.
 * Supports ?categories_only=true to return just category counts for auto-hide.
 * ?mine=true returns only the signed-in member's own businesses.
 */
export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("mine") === "true")
    return handleRestoredOwnBusinesses(request);
  return restoredMarketplaceResponse(request, "businesses");
}
