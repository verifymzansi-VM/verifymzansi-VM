import type { NextRequest } from "next/server";
import {
  FoundationPasswordAuthError,
  signInFoundationPassword,
} from "@/lib/foundation/password-auth";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";
import { handleFoundationAuthAttempt } from "../_lib/attempt-route";

/** Native Auth consumes the challenge once and stages the resulting session.
 * Each answered attempt goes to the security log: the account on success, a
 * fingerprint of the typed email on a refusal (never the email or password). */
export function POST(request: NextRequest) {
  return handleFoundationAuthAttempt({
    request,
    action: "auth:login",
    unavailableMessage: "Sign-in is temporarily unavailable",
    operation: async (connection, input, cookies) => {
      let accountId: string;
      try {
        accountId = await signInFoundationPassword(connection, input, cookies);
      } catch (error) {
        if (
          error instanceof FoundationPasswordAuthError &&
          (error.status === 401 || error.status === 429)
        ) {
          const email = (input as { email?: unknown } | null)?.email;
          recordSecurityEvent({
            event: error.status === 429 ? "auth.sign_in.blocked" : "auth.sign_in.failed",
            email: typeof email === "string" ? email : null,
            reason:
              error.status === 429 ? "auth_rate_limited" : (error.code ?? "invalid_credentials"),
            ...securityContext(request),
          });
        }
        throw error;
      }
      recordSecurityEvent({
        event: "auth.sign_in.succeeded",
        accountId,
        reason: "password",
        ...securityContext(request),
      });
      return { ok: true };
    },
    refusal: (error) =>
      error instanceof FoundationPasswordAuthError
        ? { status: error.status, error: error.message, code: error.code }
        : null,
  });
}
