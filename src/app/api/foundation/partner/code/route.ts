import type { NextRequest } from "next/server";
import { enterFoundationPartnerCode, PartnerCodeError } from "@/lib/foundation/partners";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("FoundationPartnerCode");

/** The dashboard's code box: links the signed-in member to the partner whose
 * code they typed (within 7 days of sign-up, before their first payment). */
export function POST(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "partner:code",
    mutate: true,
    maxBytes: 1024,
    signInMessage: "Sign in to continue",
    unavailableMessage: "The partner code could not be checked. Try again later.",
    command: enterFoundationPartnerCode,
    refusal: (error) =>
      error instanceof PartnerCodeError
        ? {
            status: error.reason === "unknown" ? 404 : error.reason === "invalid" ? 400 : 409,
            error: error.message,
            reason: `partner_code_${error.reason}`,
          }
        : null,
  });
}
