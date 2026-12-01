import type { NextRequest } from "next/server";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { staffCommandRefusal } from "@/lib/foundation/staff-command";
import { findStaffAccount, staffAccountQuery } from "@/lib/foundation/staff-accounts";

const log = createLogger("AdminAccounts");

/**
 * POST /api/admin/accounts
 *
 * Finds one account by its exact email address or account number. A POST so
 * the typed address never sits in a URL or a log line. Same-origin, CSRF and
 * a per-client rate limit (handleFoundationOwnerRoute); the database checks
 * account:restore (governors and admins) and records every search.
 */
export async function POST(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "admin:accounts:find",
    mutate: true,
    signInMessage: "Sign in to search accounts",
    unavailableMessage: "The search could not be completed. Try again.",
    refusal: staffCommandRefusal,
    command: async (api, input) => ({
      account: await findStaffAccount(api, staffAccountQuery.parse(input).query),
    }),
  });
}
