import "server-only";

import { z } from "zod";
import {
  createFoundationAuthAttempt,
  foundationVerificationCookies,
  type FoundationAuthCookies,
} from "./auth-attempt";
import { foundationRegistrationSchema } from "./registration-input";
import { isPwnedPassword, PWNED_PASSWORD_ERROR } from "../security/pwned-passwords";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";
import { parseFoundationConnection } from "./connection";
import { reachedAuthEmailLimit } from "./auth-email-limit";

export class FoundationRegistrationError extends Error {
  override name = "FoundationRegistrationError";
  constructor(
    readonly status: 400 | 429 | 503,
    breached = false,
    /** Whether the attempt counts against the sign-up limits: only an Auth
     * answer that shows the CAPTCHA was checked and passed
     * (CHECKED_CAPTCHA_REFUSALS). */
    readonly countsAsAttempt = false
  ) {
    super(
      breached
        ? PWNED_PASSWORD_ERROR
        : status === 400
          ? "Check the registration details and complete the CAPTCHA"
          : status === 429
            ? "Too many attempts; try again shortly"
            : "Registration is temporarily unavailable"
    );
  }
}

/**
 * Auth refusals that come after its CAPTCHA check, so the attempt was real and
 * counts against the sign-up limits, like a created account or the uniform
 * answer for an existing or uninvited address (those return normally and
 * always count). Anything else never counts: a refused CAPTCHA, Auth's own
 * rate limit (429, which may come before its CAPTCHA check), 5xx, timeouts
 * and network failures, so made-up tokens can never spend a shared network's
 * limit.
 */
const CHECKED_CAPTCHA_REFUSALS: ReadonlySet<string> = new Set([
  "weak_password",
  "validation_failed",
  "email_address_invalid",
]);

/** The target's auth.users triggers create its private profile and record the
 * current Terms version as accepted at sign-up. Display name is an unverified
 * claim, never authority. The authenticated posting-terms command separately
 * records acceptance of each posting-terms version before a first post.
 */
export async function registerFoundationAccount(
  connection: unknown,
  input: unknown,
  redirectTo: string,
  cookies: FoundationAuthCookies,
  fetcher: typeof fetch = createTimeoutFetch(),
  registrationHints?: { first_name: string; last_name: string; phone: string }
): Promise<void> {
  const parsed = foundationRegistrationSchema.safeParse(input);
  if (!parsed.success) throw new FoundationRegistrationError(400);
  try {
    const config = parseFoundationConnection(connection);
    let breached: boolean;
    try {
      breached = await isPwnedPassword(parsed.data.password);
    } catch {
      throw new FoundationRegistrationError(503);
    }
    if (breached) throw new FoundationRegistrationError(400, true);
    const verifierWrites: Parameters<FoundationAuthCookies["setAll"]>[0] = [];
    const attempt = createFoundationAuthAttempt(
      config,
      {
        getAll: () => cookies.getAll(),
        setAll: async (items, headers) => {
          verifierWrites.push(...foundationVerificationCookies(items));
          await cookies.setAll(items, headers);
        },
      },
      fetcher
    );
    const { email, password, displayName, turnstileToken } = parsed.data;
    const { data, error } = await attempt.auth.signUp({
      email,
      password,
      options: {
        // terms_accepted: the form's Terms box was ticked (the schema requires
        // it). The database records the current Terms version against the new
        // account when Auth creates it; the detail can say nothing else.
        data: { ...registrationHints, display_name: displayName, terms_accepted: true },
        emailRedirectTo: redirectTo,
        captchaToken: turnstileToken,
      },
    });
    if (attempt.cookieAccessFailed()) throw new FoundationRegistrationError(503);
    if (error) {
      // An existing address, or one the sign-up guard turns away while
      // registration is by invitation only (403), gets the same reply as a
      // new account, so the answer never reveals who is invited or registered.
      // Auth's email limit gets the same reply.
      if (
        reachedAuthEmailLimit(error, "registration") ||
        error.code === "user_already_exists" ||
        error.code === "email_exists" ||
        (error.status === 403 && error.code !== "signup_disabled")
      ) {
        // The SDK removes this attempt's verifier on an explicit refusal.
        // Restore only its random PKCE state so cookie deletion cannot reveal
        // that the address exists while the response body promises anonymity.
        await cookies.setAll(verifierWrites, {});
        return;
      }
      throw new FoundationRegistrationError(
        error.status === 429
          ? 429
          : error.code === "signup_disabled" || ![400, 401, 403, 422].includes(error.status ?? 0)
            ? 503
            : 400,
        false,
        CHECKED_CAPTCHA_REFUSALS.has(error.code ?? "")
      );
    }
    // Confirmed-email signup is mandatory. Discard an unexpected auto-login.
    if (data.session || !z.uuid().safeParse(data.user?.id).success)
      throw new FoundationRegistrationError(503);
  } catch (error) {
    if (error instanceof FoundationRegistrationError) throw error;
    throw new FoundationRegistrationError(503);
  }
}
