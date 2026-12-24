import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { isMemberAction } from "./member-limits";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import type { FoundationAuthenticatedApi } from "@/lib/foundation/authenticated-api";
import {
  FoundationAccountContextError,
  type FoundationAccountContext,
} from "@/lib/foundation/account-context";
import { memberSecondStepOf } from "@/lib/foundation/error-reasons";
import { memberTwoStepHref, type MemberSecondStep } from "@/lib/foundation/auth-navigation";
import { enforceMutationRequest } from "@/lib/utils/mutation-guard";
import type { Logger } from "@/lib/utils/logger";
import { parseJsonRequest } from "@/lib/utils/api";
import {
  checkLocalRateLimit,
  checkRateLimit,
  getClientRateLimitIdentity,
} from "@/lib/utils/rate-limit";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";
import { logRequestFailure } from "@/lib/utils/request-failure";

export const foundationNoStore = {
  "Cache-Control": "private, no-store",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
};

/** A known command refusal: HTTP status, user-facing message and stable reason. */
export type FoundationRefusal = {
  status: number;
  error: string;
  reason: string;
  code?: string;
  issues?: Array<{ path: string; message: string }>;
  details?: Record<string, string>;
  redirectUrl?: string;
  upgradeUrl?: string;
  /** Seconds until the request may be made again (sent as Retry-After too). */
  retryAfter?: number;
};

/**
 * The second sign-in step a failed command was refused for
 * (internal.member_second_step), read from the database error or the account
 * read that carries it, directly or as the cause of a wrapping error.
 */
export function thrownMemberSecondStep(error: unknown): MemberSecondStep | null {
  let current = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    if (current instanceof FoundationAccountContextError) return current.secondStep;
    const step = memberSecondStepOf(current as Parameters<typeof memberSecondStepOf>[0]);
    if (step) return step;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** The refusal sent for a command the second sign-in step would allow: the
 * member's screen opens the two-step page (code second_step_required). */
export function memberSecondStepRefusal(step: MemberSecondStep): FoundationRefusal {
  return {
    status: 403,
    error:
      step === "setup"
        ? "Set up an authenticator app to continue."
        : "Enter the code from your authenticator app to continue.",
    reason: "second_step_required",
    code: "second_step_required",
    redirectUrl: memberTwoStepHref(step, "/dashboard"),
  };
}

/** The GoTrue-verified caller given to a command that asks for it. */
type FoundationOwnerCaller = {
  accountId: string;
  sessionId: string;
  /** When this session last signed in with a password or Google (seconds),
   * or null (foundationLatestSignIn in sign-in-claims.ts). */
  signedInAt?: number | null;
  /** When this session last used its authenticator app (seconds), or null. */
  authenticatorAt?: number | null;
  /** Verified account context handed over by middleware on GET/HEAD reads. */
  account?: FoundationAccountContext;
  /** The account has a verified authenticator app and this session's token
   * is not aal2, so every member command refuses it (second_step_required). */
  authenticatorStepMissing?: boolean;
};

/** Owner route on the foundation project: same-origin and CSRF for writes,
 * per-client rate limit (blocking when the limiter is degraded), a
 * GoTrue-verified session, bounded JSON and exactly one command with no
 * automatic retry. Unknown failures become a generic 503 carrying a request
 * reference; the matching log line names the error type, failed command and
 * database error code. */
export async function handleFoundationOwnerRoute<T>({
  request,
  log,
  action,
  mutate,
  unavailableMessage,
  signInMessage,
  command,
  refusal,
  includeAccountId = false,
  requireCaller = false,
  maxBytes = 4096,
  successStatus = 200,
  responseHeaders,
  localReadLimit,
  accountLimit = isMemberAction(action),
}: {
  request: NextRequest;
  log: Logger;
  action: string;
  mutate: boolean;
  unavailableMessage: string;
  signInMessage: string;
  command: (
    api: FoundationAuthenticatedApi,
    input: unknown,
    caller?: FoundationOwnerCaller
  ) => Promise<T>;
  refusal: (error: unknown) => FoundationRefusal | null;
  includeAccountId?: boolean;
  requireCaller?: boolean;
  maxBytes?: number;
  successStatus?: 200 | 201;
  responseHeaders?: (data: T) => Record<string, string>;
  /** Opt-in per-minute local rate limit for high-frequency GET read polls,
   * avoiding cross-continental Durable Object calls on read-only polls. */
  localReadLimit?: number;
  /** Keeps `action`'s limit per account and checks the address against the
   * wider `<action>:address` ceiling, for what many members do from one shared
   * mobile network address. On for every member action (member-limits.ts). */
  accountLimit?: boolean;
}) {
  const unavailable = (reference: string) =>
    NextResponse.json(
      { error: unavailableMessage, reference },
      { status: 503, headers: foundationNoStore }
    );
  if (mutate) {
    const blocked = enforceMutationRequest(request, log);
    if (blocked) return blocked;
  }
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch (error) {
    return unavailable(
      logRequestFailure(log, "Foundation binding unavailable", { request, error, action })
    );
  }
  type Limit = { limited: boolean; retryAfter?: number; degraded?: boolean };
  // Only GET reads go ahead when the limiter is down: some non-mutate POST
  // commands still write (verification/session/start).
  const sharedLimit = (key: string, limitAction: string): Promise<Limit> =>
    checkRateLimit({
      key,
      action: limitAction,
      degradedMode: request.method === "GET" ? "open" : "block",
    });
  const limitRefusal = (limit: Limit) =>
    limit.limited || (limit.degraded && request.method !== "GET")
      ? NextResponse.json(
          {
            error: limit.degraded
              ? "Protection is temporarily unavailable"
              : "Too many requests; try again shortly",
            ...(limit.degraded ? {} : { code: "rate_limited", retryAfter: limit.retryAfter ?? 60 }),
          },
          {
            status: limit.degraded ? 503 : 429,
            headers: { "Retry-After": String(limit.retryAfter ?? 60) },
          }
        )
      : null;
  let api: FoundationAuthenticatedApi | undefined;
  let caller: FoundationOwnerCaller | undefined;
  try {
    const clientKey = getClientRateLimitIdentity(request).key;
    const localRead = localReadLimit !== undefined && !mutate && request.method === "GET";
    const refused = limitRefusal(
      localRead
        ? checkLocalRateLimit(clientKey, action, localReadLimit)
        : await sharedLimit(clientKey, accountLimit ? `${action}:address` : action)
    );
    if (refused) return context.respond(refused);
    try {
      if (includeAccountId || requireCaller || accountLimit) {
        const verified = await context.authenticateCaller();
        api = verified.api;
        caller = {
          accountId: verified.accountId,
          sessionId: verified.sessionId,
          signedInAt: verified.signedInAt,
          authenticatorAt: verified.authenticatorAt,
          account: verified.account,
          authenticatorStepMissing: verified.authenticatorStepMissing,
        };
      } else api = await context.authenticate();
    } catch (error) {
      if (!(error instanceof FoundationSessionError) || error.status === 503)
        return context.respond(
          unavailable(
            logRequestFailure(log, "Foundation session check unavailable", {
              request,
              error,
              action,
            })
          )
        );
      return context.respond(NextResponse.json({ error: signInMessage }, { status: 401 }));
    }
    if (accountLimit && caller && !localRead) {
      const own = limitRefusal(await sharedLimit(caller.accountId, action));
      if (own) return context.respond(own);
    }
    let input: unknown = null;
    if (mutate) {
      input = await parseJsonRequest(request, { maxBytes });
      if (input === null)
        return context.respond(
          NextResponse.json({ error: "Check the details and try again" }, { status: 400 })
        );
    }
    const data = await command(api, input, caller);
    return context.respond(
      NextResponse.json(includeAccountId ? { account_id: caller?.accountId, data } : data, {
        status: successStatus,
        headers: responseHeaders?.(data),
      })
    );
  } catch (error) {
    const step = thrownMemberSecondStep(error);
    const known = step ? memberSecondStepRefusal(step) : refusal(error);
    if (known?.status === 403)
      recordSecurityEvent({
        event: "request.permission_denied",
        accountId: caller?.accountId,
        ...securityContext(request),
        reason: known.reason,
      });
    const logFailure = () =>
      logRequestFailure(log, "Foundation owner request failed", { request, error, api, action });
    if (!known) return context.respond(unavailable(logFailure()));
    // A refusal that means "unavailable" (5xx) is still a failure to explain.
    const reference = known.status >= 500 ? logFailure() : undefined;
    return context.respond(
      NextResponse.json(
        {
          error: known.error,
          reason: known.reason,
          ...(reference ? { reference } : {}),
          ...(known.code ? { code: known.code } : {}),
          ...(known.issues ? { issues: known.issues } : {}),
          ...(known.details ? { details: known.details } : {}),
          ...(known.redirectUrl ? { redirectUrl: known.redirectUrl } : {}),
          ...(known.upgradeUrl ? { upgradeUrl: known.upgradeUrl } : {}),
          ...(known.retryAfter ? { retryAfter: known.retryAfter } : {}),
        },
        {
          status: known.status,
          ...(known.retryAfter ? { headers: { "Retry-After": String(known.retryAfter) } } : {}),
        }
      )
    );
  }
}
