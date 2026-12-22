import type { SupabaseClient } from "@supabase/supabase-js";

function isRetryableAuthFetchError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AuthRetryableFetchError"
  );
}

/**
 * How long one authenticator step may take before the page gives up. A code
 * check is two Auth requests (challenge, then verify), each with its own
 * 15-second fetch limit, and may first refresh the session; this limit sits
 * above all of them, so it only ends a check that has truly stopped
 * answering, never a slow one that is about to succeed.
 */
const AUTHENTICATOR_REQUEST_DEADLINE_MS = 50_000;

/**
 * How long the page waits to learn which step the member is on (one read of
 * their authenticator list) before offering Try again. The read is local and
 * quick; one that hangs (often another tab holding the sign-in lock after an
 * account switch) should not leave a spinner on screen.
 */
export const AUTHENTICATOR_LIST_DEADLINE_MS = 8_000;

/** Rejects when `request` has not answered in time, so a button can never keep
 * spinning without saying what went wrong. */
export function withAuthenticatorDeadline<T>(
  request: PromiseLike<T>,
  deadlineMs: number = AUTHENTICATOR_REQUEST_DEADLINE_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("authenticator request timed out")), deadlineMs);
  });
  return Promise.race([Promise.resolve(request), deadline]).finally(() => clearTimeout(timer));
}

/**
 * - verified: the code was right and this session is now at the second step
 *   (aal2), so the server accepts it on the next request;
 * - wrong_code: Auth refused the code (or its one-time challenge);
 * - rate_limited: too many attempts; the member waits before trying again;
 * - not_raised: Auth took the code but this browser's session is not at the
 *   second step, so the server would still ask for it.
 */
export type AuthenticatorCodeResult = "verified" | "wrong_code" | "rate_limited" | "not_raised";

type MfaClient = Pick<SupabaseClient, "auth">;

/** Auth answers about the code itself; anything else means it was not checked. */
const CODE_REFUSALS = new Set(["mfa_verification_failed", "mfa_challenge_expired"]);

/**
 * Checks a 6-digit code from the member's authenticator app (Supabase TOTP)
 * and confirms the session was raised. Auth returns its errors instead of
 * throwing them: only a refusal of the code counts as a wrong code. A network
 * failure, a server error or no answer in time throws, so the page says the
 * code could not be checked rather than that it was wrong.
 */
export async function verifyAuthenticatorCode(
  client: MfaClient,
  factorId: string,
  code: string
): Promise<AuthenticatorCodeResult> {
  const { error } = await withAuthenticatorDeadline(
    client.auth.mfa.challengeAndVerify({ factorId, code })
  );
  if (error) {
    const status = (error as { status?: number }).status ?? 0;
    const reason = (error as { code?: string }).code;
    if (status === 429 || reason === "over_request_rate_limit") return "rate_limited";
    if (isRetryableAuthFetchError(error) || status === 0 || status >= 500) throw error;
    if (reason && CODE_REFUSALS.has(reason)) return "wrong_code";
    // A refusal Auth gave with no known reason (older servers): still an
    // answer about this code, so the member is asked for a fresh one.
    if (status >= 400) return "wrong_code";
    throw error;
  }
  const { data: level } = await withAuthenticatorDeadline(
    client.auth.mfa.getAuthenticatorAssuranceLevel()
  );
  return level?.currentLevel === "aal2" ? "verified" : "not_raised";
}
