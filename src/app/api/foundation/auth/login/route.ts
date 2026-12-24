import type { NextRequest } from "next/server";
import {
  FoundationPasswordAuthError,
  signInFoundationPassword,
} from "@/lib/foundation/password-auth";
import { foundationAuthEmail } from "@/lib/foundation/auth-input";
import { limiterNetworkAddressKey } from "@/lib/foundation/limiter-key";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";
import { clientNetworkKey } from "@/lib/utils/client-network-key";
import { checkRateLimit } from "@/lib/utils/rate-limit";
import { handleFoundationAuthAttempt } from "../_lib/attempt-route";

/** The limit on refused passwords for the typed email from this network, or
 * null when no valid email was typed (Auth is then never asked). */
async function wrongPasswordLimit(request: NextRequest, input: unknown) {
  const email = foundationAuthEmail.safeParse((input as { email?: unknown } | null)?.email);
  return email.success
    ? {
        key: await limiterNetworkAddressKey(clientNetworkKey(request), email.data),
        action: "auth:login:email",
        degradedMode: "block" as const,
      }
    : null;
}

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
      // Only checked here, and spent below once Auth (which verifies the
      // CAPTCHA) has refused the details: other people on a shared network
      // cannot use up a member's attempts without solving a CAPTCHA each time.
      const wrong = await wrongPasswordLimit(request, input);
      try {
        const limit = wrong && (await checkRateLimit({ ...wrong, readOnly: true }));
        if (limit?.degraded) throw new FoundationPasswordAuthError(503);
        if (limit?.limited) throw new FoundationPasswordAuthError(429);
        accountId = await signInFoundationPassword(connection, input, cookies);
      } catch (error) {
        if (wrong && error instanceof FoundationPasswordAuthError && error.wrongDetails)
          await checkRateLimit(wrong);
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
