import type { NextRequest } from "next/server";
import {
  readFoundationAccountContext,
  FoundationAccountContextError,
} from "@/lib/foundation/account-context";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";

const log = createLogger("FoundationAccountSession");
export function GET(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "profile:read",
    mutate: false,
    localReadLimit: 120,
    unavailableMessage: "Your account details are temporarily unavailable",
    signInMessage: "Sign in to view your account",
    requireCaller: true,
    // A session whose token still owes the second sign-in step gets the
    // refusal the database would give, without asking the database (which
    // stays the real guard).
    command: (api, _input, caller) => {
      if (caller?.authenticatorStepMissing)
        throw new FoundationAccountContextError("forbidden", "code");
      return readFoundationAccountContext(api);
    },
    refusal: (error) =>
      error instanceof FoundationAccountContextError && error.reason === "forbidden"
        ? {
            status: 403,
            error: "Account access is unavailable",
            reason: "account_access_unavailable",
          }
        : null,
  });
}
