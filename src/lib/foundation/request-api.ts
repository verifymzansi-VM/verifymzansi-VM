import "server-only";

import {
  createServerClient,
  combineChunks,
  stringFromBase64URL,
  type CookieMethodsServer,
} from "@supabase/ssr";
import { createClient, type User } from "@supabase/supabase-js";
import { z } from "zod";
import type { FoundationRuntimeAuthenticatedDatabase as FoundationAuthenticatedDatabase } from "../../../database/foundation/runtime-api-types";
import { createFoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationAccountContext } from "./account-context";
import { parseFoundationConnection } from "./connection";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";
import { createBusyRetryFetch } from "./busy-retry";
import { foundationRpcClientOptions } from "./public-api";
import {
  createFoundationPasswordUpdater,
  createFoundationPasswordResetter,
} from "./password-update";
import { createFoundationEmailChanger } from "./email-change";
import { foundationRecoveryClaim, foundationRecoveryOpened } from "./recovery-claims";
import { digestFoundationToken } from "./page-session-digest";
import {
  foundationLatestAuthenticatorStep,
  foundationLatestSignIn,
  foundationSignedInWithPassword,
} from "./sign-in-claims";

type RequestCookies = Required<Pick<CookieMethodsServer, "getAll" | "setAll">>;
export class FoundationSessionError extends Error {
  override name = "FoundationSessionError";
  constructor(readonly status: 401 | 503) {
    super("A verified foundation account session is required");
  }
}
const authFailureStatus = (error: { status?: number }): 401 | 503 =>
  [400, 401, 403, 422].includes(error.status ?? 0) ? 401 : 503;
const caller = z.object({
  iss: z.string(),
  sub: z.uuid(),
  exp: z.number().int().positive(),
  session_id: z.uuid(),
  amr: z.unknown().optional(),
  aal: z.unknown().optional(),
});

/** GoTrue's own rule (User.HasMFAEnabled): any verified factor of any kind. */
function hasVerifiedFactor(user: { factors?: unknown }) {
  return (
    Array.isArray(user.factors) &&
    user.factors.some(
      (factor: unknown) =>
        !!factor &&
        typeof factor === "object" &&
        (factor as Record<string, unknown>).status === "verified"
    )
  );
}

/** One request, one explicit foundation project, one verified caller token.
 * The caller must forward BOTH cookie writes and cache headers from setAll to
 * its response before streaming. Proxy/route integration owns that response;
 * this bridge never swallows a failed cookie write or falls back to legacy Auth.
 * getSession supplies a candidate token only. GoTrue verifies that exact token;
 * SQL still enforces live session, account, MFA and command-specific authority.
 */
export async function createFoundationRequestApi(
  input: unknown,
  cookies: RequestCookies,
  fetcher: typeof fetch = createTimeoutFetch()
) {
  return (await createFoundationRequestCaller(input, cookies, fetcher)).api;
}

/** Same verification, also returning the GoTrue-verified account id for
 * trusted server commands that act on the caller's behalf. */
export async function createFoundationRequestCaller(
  input: unknown,
  cookies: RequestCookies,
  fetcher: typeof fetch = createTimeoutFetch()
) {
  const config = parseFoundationConnection(input);
  if (typeof cookies?.getAll !== "function" || typeof cookies?.setAll !== "function")
    throw new Error("A complete request cookie adapter is required");
  let cookieAccessFailed = false;
  const renewal = createBusyRetryFetch(fetcher);
  const auth = createServerClient<FoundationAuthenticatedDatabase, "api">(
    config.url,
    config.publishableKey,
    {
      cookieOptions: { secure: config.url.startsWith("https://") },
      db: { schema: "api", retry: false },
      cookies: {
        async getAll() {
          try {
            return await cookies.getAll();
          } catch {
            cookieAccessFailed = true;
            return [];
          }
        },
        async setAll(items, headers) {
          // Auth was too busy to renew the session. The SDK then clears the
          // session cookies as if it had ended; keep them for the next request.
          if (renewal.busy()) return;
          try {
            await cookies.setAll(items, headers);
          } catch {
            // SDK refresh subscribers must settle normally. Propagating a
            // callback exception can leave an unhandled refresh rejection;
            // record failure and deny the API immediately after the await.
            cookieAccessFailed = true;
          }
        },
      },
      global: {
        fetch: (request, init) =>
          renewal.fetch(request, {
            ...init,
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
          }),
      },
    }
  ).auth;

  let failureStatus: 401 | 503 = 401;
  try {
    const { data, error } = await auth.getSession();
    if (cookieAccessFailed) failureStatus = 503;
    else if (error) failureStatus = authFailureStatus(error);
    if (cookieAccessFailed || error || !data.session?.access_token) throw new Error();
    const token = data.session.access_token;
    const verified = await verifyFoundationCallerToken(config, token, fetcher);
    if (cookieAccessFailed) throw new FoundationSessionError(503);
    return {
      ...verified,
      /** Digest of the exact token GoTrue verified here (page-session-handoff.ts). */
      tokenDigest: () => digestFoundationToken(token),
      updatePassword: createFoundationPasswordUpdater(config, token, verified.accountId, fetcher, {
        email: verified.user.email,
        authenticatorStepMissing: verified.authenticatorStepMissing,
        signedInAt: verified.signedInAt,
      }),
      /** Starts an email change for this same session (email-change.ts). */
      changeEmail: createFoundationEmailChanger(config, token, verified.accountId, fetcher),
      resetPassword: verified.recovery
        ? createFoundationPasswordResetter(
            config,
            token,
            verified.accountId,
            verified.recovery.issuedAt,
            fetcher
          )
        : null,
    };
  } catch (error) {
    if (error instanceof FoundationSessionError) throw error;
    // Never include cookie contents, tokens or provider error bodies.
    throw new FoundationSessionError(failureStatus);
  }
}

/** The unexpired claims of a token issued by this project's Auth. A local
 * shape check only: it never verifies the signature or the live session. */
export function readUnverifiedFoundationTokenClaims(input: unknown, token: string) {
  const config = parseFoundationConnection(input);
  const claims = caller.parse(
    JSON.parse(atob(token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")))
  );
  if (claims.iss !== `${config.url}/auth/v1` || claims.exp * 1000 <= Date.now()) throw new Error();
  return claims;
}

/** Build a caller from an HMAC-verified middleware gate handoff for the exact
 * unexpired token carried in this request's cookies, avoiding a duplicate GoTrue
 * round-trip on protected GET/HEAD API reads. */
export function buildHandedFoundationCaller(
  input: unknown,
  token: string,
  handed: { user: User; account: FoundationAccountContext },
  fetcher: typeof fetch = createTimeoutFetch()
) {
  const config = parseFoundationConnection(input);
  const claims = readUnverifiedFoundationTokenClaims(config, token);
  if (
    claims.sub !== handed.account.account_id ||
    handed.user.id !== claims.sub ||
    handed.user.is_anonymous
  ) {
    return null;
  }
  const api = createFoundationAuthenticatedApi(config, token, fetcher);
  const recovery = foundationRecoveryClaim(claims.session_id, claims.amr);
  const signedInAt = foundationLatestSignIn(claims.amr);
  const authenticatorStepMissing = hasVerifiedFactor(handed.user) && claims.aal !== "aal2";
  return {
    api,
    accountId: claims.sub,
    sessionId: claims.session_id,
    user: handed.user,
    account: handed.account,
    recovery,
    openedByRecovery: foundationRecoveryOpened(claims.amr),
    signedInAt,
    signedInWithPassword: foundationSignedInWithPassword(claims.amr),
    authenticatorAt: foundationLatestAuthenticatorStep(claims.amr),
    authenticatorStepMissing,
    tokenDigest: () => digestFoundationToken(token),
    updatePassword: createFoundationPasswordUpdater(config, token, claims.sub, fetcher, {
      email: handed.user.email,
      authenticatorStepMissing,
      signedInAt,
    }),
    changeEmail: createFoundationEmailChanger(config, token, claims.sub, fetcher),
    resetPassword: recovery
      ? createFoundationPasswordResetter(config, token, claims.sub, recovery.issuedAt, fetcher)
      : null,
  };
}

/** Verify an explicit candidate without reading, persisting or refreshing a session. */
async function verifyFoundationCallerToken(input: unknown, token: string, fetcher: typeof fetch) {
  const config = parseFoundationConnection(input);
  let failureStatus: 401 | 503 = 401;
  try {
    const api = createFoundationAuthenticatedApi(config, token, fetcher);
    const claims = readUnverifiedFoundationTokenClaims(config, token);
    const auth = createClient(
      config.url,
      config.publishableKey,
      foundationRpcClientOptions(fetcher)
    ).auth;
    const verified = await auth.getUser(token);
    if (verified.error) failureStatus = authFailureStatus(verified.error);
    if (
      verified.error ||
      !verified.data.user ||
      verified.data.user.id !== claims.sub ||
      verified.data.user.is_anonymous
    )
      throw new Error();
    // Server-only caller data; role authority still comes from live SQL.
    return {
      api,
      accountId: claims.sub,
      sessionId: claims.session_id,
      user: verified.data.user,
      recovery: foundationRecoveryClaim(claims.session_id, claims.amr),
      /** Opened by a reset link, or another emailed link redeemed straight at
       * Auth, at any age (see foundationRecoveryOpened). */
      openedByRecovery: foundationRecoveryOpened(claims.amr),
      /** When this session last signed in (seconds), or null (sign-in-claims.ts). */
      signedInAt: foundationLatestSignIn(claims.amr),
      /** Signed in with a password in this session (so the account has one). */
      signedInWithPassword: foundationSignedInWithPassword(claims.amr),
      /** When this session last used its authenticator app (seconds), or null. */
      authenticatorAt: foundationLatestAuthenticatorStep(claims.amr),
      /** The account has a verified authenticator this session has not used
       * (its token is not `aal2`), so Auth refuses a password change. */
      authenticatorStepMissing: hasVerifiedFactor(verified.data.user) && claims.aal !== "aal2",
    };
  } catch {
    // Never include cookie contents, tokens or provider error bodies.
    throw new FoundationSessionError(failureStatus);
  }
}

/** Protected Server Components cannot publish a refreshed cookie. SDK cookie
 * utilities assemble only a candidate here; GoTrue verifies its exact token.
 * No refresh token is consumed, trusted, persisted or returned to the caller.
 */
export async function readFoundationRequestCaller(
  input: unknown,
  cookies: Required<Pick<CookieMethodsServer, "getAll">>,
  fetcher: typeof fetch = createTimeoutFetch()
) {
  const config = parseFoundationConnection(input);
  return verifyFoundationCallerToken(
    config,
    await readFoundationCookieToken(config, cookies),
    fetcher
  );
}

/** The access token this project's session cookies carry, unverified. Callers
 * must verify it (GoTrue) or bind it to a verification made for this request. */
export async function readFoundationCookieToken(
  input: unknown,
  cookies: Required<Pick<CookieMethodsServer, "getAll">>
) {
  const config = parseFoundationConnection(input);
  let values: Map<string, string>;
  try {
    values = new Map(((await cookies.getAll()) ?? []).map(({ name, value }) => [name, value]));
  } catch {
    throw new FoundationSessionError(503);
  }
  let token: string;
  try {
    const base = `sb-${new URL(config.url).hostname.split(".")[0]}-auth-token`;
    const combined = await combineChunks(base, (name) => values.get(name));
    if (!combined || combined.length > 32768) throw new Error();
    const decoded = combined.startsWith("base64-")
      ? stringFromBase64URL(combined.slice(7))
      : combined;
    token = z
      .object({ access_token: z.string().min(1).max(8192) })
      .parse(JSON.parse(decoded)).access_token;
  } catch {
    throw new FoundationSessionError(401);
  }
  return token;
}
