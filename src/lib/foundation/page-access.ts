import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import type { CookieMethodsServer } from "@supabase/ssr";
import { createFoundationRequestCaller, FoundationSessionError } from "./request-api";
import { readFoundationAccountContext, FoundationAccountContextError } from "./account-context";
import { readFoundationRuntimeConnection } from "./runtime-connection";
import {
  FOUNDATION_POST_SIGNUP_PATH,
  MEMBER_TWO_STEP_PATH,
  memberTwoStepHref,
  type MemberSecondStep,
} from "./auth-navigation";
import { readMyRestrictionStatus } from "./enforcement";
import { rememberFoundationPageSession } from "./page-session-handoff";
import { STAFF_MFA_PATH } from "../auth/staff-mfa";
import { staffReturnPath } from "../auth/staff-mfa-links";

function under(path: string, prefix: string) {
  return path === prefix || path.startsWith(prefix + "/");
}

/** Uses the verified London caller (GoTrue) and live canonical account, never
 * source tables, JWT role metadata or a phone-gate cookie. Every API command
 * still authorizes its own operation in SQL. A page request that passes hands
 * this verified answer to its render (page-session-handoff.ts): page layouts
 * then take the session, account and staff state from it instead of checking
 * again, so only a full GoTrue + account-context check may hand one over. */
export async function checkFoundationPageAccess(request: NextRequest, authPage: boolean) {
  const path = request.nextUrl.pathname;
  const apiRequest = path.startsWith("/api/");
  const pending: Parameters<NonNullable<CookieMethodsServer["setAll"]>>[0] = [];
  const reply = (response: NextResponse) => {
    for (const { name, value, options } of pending) response.cookies.set(name, value, options);
    const keepRouteCacheControl =
      path.startsWith("/api/profile/avatar/") &&
      response.headers.get("x-middleware-next") === "1" &&
      pending.length === 0;
    if (!keepRouteCacheControl) {
      response.headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
    }
    response.headers.set("CDN-Cache-Control", "no-store");
    response.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
    return response;
  };
  const next = () => NextResponse.next({ request: { headers: request.headers } });
  const redirect = (pathname: string) =>
    reply(NextResponse.redirect(new URL(pathname, request.url)));
  const refuse = (status: number, error: string) => reply(NextResponse.json({ error }, { status }));
  const staffPath = ["/admin", "/api/admin", "/api/foundation/staff", "/staff"].some((prefix) =>
    under(path, prefix)
  );
  // Same answer as checkStaffApiMfa, so every staff screen sends the person to
  // the two-step page and back instead of showing an error.
  const staffMfaRequired = () =>
    reply(
      NextResponse.json(
        {
          error: "Verify with your authenticator app to continue.",
          code: "mfa_required",
          verifyUrl: STAFF_MFA_PATH,
          redirectUrl: STAFF_MFA_PATH,
        },
        { status: 403 }
      )
    );
  // The database asks this session for the second sign-in step
  // (internal.member_second_step): pages go to the member two-step page and
  // back; API calls get a refusal naming it; sign-in pages stay usable.
  const secondStep = (step: MemberSecondStep) => {
    if (apiRequest) {
      if (staffPath) return staffMfaRequired();
      const verifyUrl = memberTwoStepHref(step, "/dashboard");
      return reply(
        NextResponse.json(
          {
            error:
              step === "setup"
                ? "Set up an authenticator app to continue."
                : "Enter the code from your authenticator app to continue.",
            code: "second_step_required",
            verifyUrl,
            redirectUrl: verifyUrl,
          },
          { status: 403 }
        )
      );
    }
    if (authPage) return reply(next());
    const back =
      path === STAFF_MFA_PATH
        ? staffReturnPath(request.nextUrl.searchParams.get("next") ?? undefined)
        : path + request.nextUrl.search;
    return redirect(memberTwoStepHref(step, back));
  };
  try {
    const caller = await createFoundationRequestCaller(readFoundationRuntimeConnection(), {
      getAll: () => request.cookies.getAll(),
      setAll(items) {
        for (const item of items) {
          // Refresh the downstream request too, avoiding another refresh using
          // stale incoming chunks in the Server Component or route handler.
          request.cookies.set(item.name, item.value);
          pending.push(item);
        }
      },
    });
    if (path === "/banned") {
      const restriction = await readMyRestrictionStatus(caller.api, caller.accountId);
      return restriction?.status === "banned" ? reply(next()) : redirect("/");
    }
    // The two-step page reads only the Auth user: the account read below is
    // the one that sends people there.
    if (path === MEMBER_TWO_STEP_PATH) return reply(next());
    let account;
    try {
      account = await readFoundationAccountContext(caller.api);
    } catch (error) {
      if (!(error instanceof FoundationAccountContextError) || error.reason !== "forbidden")
        throw error;
      if (error.secondStep) return secondStep(error.secondStep);
      const restriction = await readMyRestrictionStatus(caller.api, caller.accountId);
      if (!restriction || restriction.status === "active") throw error;
      if (
        path === "/appeals" ||
        path === "/appeals/new" ||
        path === "/dsar" ||
        (["/api/appeals", "/api/dsar/submit"].includes(path) && request.method === "POST")
      )
        return reply(next());
      if (apiRequest) return refuse(403, restriction.status === "banned" ? "Banned" : "Suspended");
      if (restriction.status === "banned") return redirect("/banned");
      if (path === "/dashboard" && request.nextUrl.searchParams.get("suspended") === "true")
        return reply(next());
      const params = new URLSearchParams({ suspended: "true" });
      if (restriction.ends_at) params.set("until", restriction.ends_at);
      return redirect("/dashboard?" + params.toString());
    }
    if (account.account_id !== caller.accountId)
      throw new FoundationAccountContextError("unavailable");
    if (authPage) return redirect(account.phone ? "/dashboard" : FOUNDATION_POST_SIGNUP_PATH);

    if (staffPath) {
      if (!account.staff) return apiRequest ? refuse(403, "Forbidden") : redirect("/dashboard");
      if (path !== STAFF_MFA_PATH && !account.staff.can_access) {
        if (apiRequest) return staffMfaRequired();
        const url = new URL(STAFF_MFA_PATH, request.url);
        if (under(path, "/admin")) url.searchParams.set("next", path + request.nextUrl.search);
        return reply(NextResponse.redirect(url));
      }
    }

    const phonePath = ["/dashboard", "/post", "/billing", "/verification"].some((prefix) =>
      under(path, prefix)
    );
    if (!apiRequest && phonePath && path !== FOUNDATION_POST_SIGNUP_PATH && !account.phone) {
      const url = new URL(FOUNDATION_POST_SIGNUP_PATH, request.url);
      url.searchParams.set("returnUrl", path + request.nextUrl.search);
      return reply(NextResponse.redirect(url));
    }
    if (request.method === "GET" || request.method === "HEAD") {
      // Page renders and protected GET/HEAD API reads reuse this HMAC-signed
      // full check instead of repeating GoTrue + get_my_account_context.
      // Optional: without it the downstream handler checks in full.
      try {
        await rememberFoundationPageSession(request, {
          tokenDigest: await caller.tokenDigest(),
          account,
          user: caller.user,
        });
      } catch {
        // Safe to ignore: without the remembered result the page runs the full
        // sign-in check itself, so nothing is skipped or trusted.
      }
    }
    return reply(next());
  } catch (error) {
    if (error instanceof FoundationSessionError && error.status === 401) {
      if (authPage) return reply(next());
      if (apiRequest) return refuse(401, "Unauthorized");
      const url = new URL("/login", request.url);
      url.searchParams.set("returnUrl", path + request.nextUrl.search);
      return reply(NextResponse.redirect(url));
    }
    if (error instanceof FoundationAccountContextError && error.secondStep)
      return secondStep(error.secondStep);
    if (error instanceof FoundationAccountContextError && error.reason === "forbidden")
      return apiRequest ? refuse(403, "Forbidden") : redirect("/error?reason=forbidden");
    // An unavailable or malformed context must never enter protected content.
    return apiRequest
      ? refuse(503, "Authentication unavailable")
      : redirect("/error?reason=unavailable");
  }
}
