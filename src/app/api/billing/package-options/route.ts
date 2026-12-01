import { handleFoundationBillingRoute } from "@/lib/foundation/billing-route";
import type { NextRequest } from "next/server";

/**
 * GET /api/billing/package-options
 *
 * The member's running Multi-listing package as its card shows it (plan B4):
 * its team, whether and from when it can be renewed, the price per slot and
 * the renewal bought; and the packages the member posts in as a team member.
 */
export async function GET(request: NextRequest) {
  return handleFoundationBillingRoute(request, "package-options");
}
