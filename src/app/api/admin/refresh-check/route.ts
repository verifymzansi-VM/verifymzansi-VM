import type { NextRequest } from "next/server";
import type { RefreshCheck } from "@/lib/admin/refresh-check";
import { evaluateStaffMfa, hasRecentSecondFactor } from "@/lib/auth/staff-mfa";
import {
  FoundationAccountContextError,
  readFoundationAccountContext,
} from "@/lib/foundation/account-context";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { FoundationStaffCommandError, staffCommandRefusal } from "@/lib/foundation/staff-command";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("AdminRefreshCheck");

/** A code this close to running out counts as run out already, so the page
 * refresh that follows a good answer is still inside the window. */
const MARGIN_MS = 60_000;

/**
 * GET /api/admin/refresh-check
 *
 * Asked by an open staff page before it refreshes itself in the background:
 * the caller's role now, and whether their authenticator code is recent enough
 * for pages that need one from the last 15 minutes. It reads the caller's own
 * account only and grants nothing: the refresh itself is checked in full by
 * the page and the database, as every page load is.
 */
export function GET(request: NextRequest) {
  return handleFoundationOwnerRoute<RefreshCheck>({
    request,
    log,
    action: "admin:refresh-check",
    mutate: false,
    localReadLimit: 60,
    requireCaller: true,
    signInMessage: "Sign in to continue",
    unavailableMessage: "This could not be checked. Try again shortly.",
    refusal: (error) =>
      error instanceof FoundationAccountContextError && error.reason === "forbidden"
        ? { status: 403, error: "Forbidden", reason: "forbidden" }
        : staffCommandRefusal(error),
    command: async (api, _input, caller) => {
      const { staff, totp_enrolled } = caller?.account ?? (await readFoundationAccountContext(api));
      if (!staff) throw new FoundationStaffCommandError(403, "Forbidden");
      const soon = new Date(Date.now() + MARGIN_MS);
      const mfa = evaluateStaffMfa(
        {
          canAccess: staff.can_access,
          totpEnrolled: totp_enrolled,
          authenticatorAt: caller?.authenticatorAt ?? null,
        },
        soon
      );
      if (mfa.status === "required")
        throw new FoundationStaffCommandError(
          403,
          "Verify with your authenticator app to continue.",
          true
        );
      return {
        role: staff.role === "governor" ? "governance_controller" : staff.role,
        recentCode: hasRecentSecondFactor(mfa, soon),
      };
    },
  });
}
