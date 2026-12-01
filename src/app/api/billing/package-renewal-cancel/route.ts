import { handleFoundationBillingRoute } from "@/lib/foundation/billing-route";
import type { NextRequest } from "next/server";

/**
 * POST /api/billing/package-renewal-cancel
 *
 * The owner asks to cancel a package renewal that has not started (plan B4).
 * Body: { packageId }. Staff then refund it in full.
 */
export async function POST(request: NextRequest) {
  return handleFoundationBillingRoute(request, "package-renewal-cancel");
}
