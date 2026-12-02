import { handleFoundationBillingRoute } from "@/lib/foundation/billing-route";
import type { NextRequest } from "next/server";

/**
 * POST /api/billing/package-renewal-checkout
 *
 * Start the Ozow payment for the next term of the member's running
 * Multi-listing package (plan B4) and return the redirect URL. Body:
 * { packageId, slots, keepPostIds?, expectedTotalCents, consent }. The
 * database checks the 14-day window, the price and the posts to keep again.
 */
export async function POST(request: NextRequest) {
  return handleFoundationBillingRoute(request, "package-renewal-checkout");
}
