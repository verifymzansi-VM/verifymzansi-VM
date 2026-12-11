import { type NextRequest } from "next/server";

import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { buildVerificationSummary, summaryRefusal } from "@/lib/foundation/verification-summary";

const log = createLogger("VerificationSummary");

/**
 * GET /api/me/verification-summary
 * The signed-in owner's business checks for the verification hub: status per
 * check per business, summary fields only.
 */
export async function GET(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "verification-summary:read",
    mutate: false,
    unavailableMessage: "Business checks could not be loaded",
    signInMessage: "Sign in to see your badges",
    refusal: summaryRefusal,
    command: (api) => buildVerificationSummary(api),
    responseHeaders: () => ({ "Cache-Control": "private, no-store" }),
  });
}
