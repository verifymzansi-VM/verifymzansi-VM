import "server-only";

import type { CookieMethodsServer } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { parseFoundationConnection } from "./connection";
import {
  buildHandedFoundationCaller,
  createFoundationRequestCaller,
  readFoundationCookieToken,
} from "./request-api";
import { FOUNDATION_PAGE_SESSION_HEADER, readFoundationPageSession } from "./page-session-handoff";
import type { FoundationAccountContext } from "./account-context";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";
import { sendQueuedEmailsSoon } from "./send-queued-emails";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const PROXY_BYPASS_HEADERS = ["x-prerender-revalidate", "x-isr"];

type RouteCaller = Awaited<ReturnType<typeof createFoundationRequestCaller>> & {
  account?: FoundationAccountContext;
};

/** Route handlers must still enforce origin/CSRF and validate each command.
 * Return every success/error response through respond() so refreshed or cleared
 * cookies and private cache headers survive. Construct once per incoming request;
 * never cache this context or its authenticated API between requests.
 */
export function createFoundationRouteContext(
  input: unknown,
  request: Pick<NextRequest, "cookies"> & {
    headers?: Pick<Headers, "get" | "has">;
    method?: string;
  },
  fetcher: typeof fetch = createTimeoutFetch(),
  options?: { sendQueuedEmails?: boolean }
) {
  const config = parseFoundationConnection(input);
  const values = new Map(request.cookies.getAll().map(({ name, value }) => [name, value]));
  const writes: Parameters<NonNullable<CookieMethodsServer["setAll"]>>[0] = [];
  let authenticated: Promise<RouteCaller> | undefined;
  let api: Promise<RouteCaller["api"]> | undefined;
  const readHandedCaller = async (): Promise<RouteCaller | null> => {
    if (request.method && request.method !== "GET" && request.method !== "HEAD") return null;
    const incoming = request.headers;
    if (!incoming || PROXY_BYPASS_HEADERS.some((name) => incoming.has(name))) return null;
    const raw = incoming.get(FOUNDATION_PAGE_SESSION_HEADER);
    if (!raw) return null;
    try {
      const token = await readFoundationCookieToken(config, {
        getAll: () => [...values].map(([name, value]) => ({ name, value })),
      });
      const handed = await readFoundationPageSession(raw, token);
      if (!handed) return null;
      return buildHandedFoundationCaller(config, token, handed, fetcher);
    } catch {
      return null;
    }
  };
  const verify = (): Promise<RouteCaller> =>
    (authenticated ??= (async () => {
      const handed = await readHandedCaller();
      if (handed) return handed;
      return createFoundationRequestCaller(
        config,
        {
          getAll: () => [...values].map(([name, value]) => ({ name, value })),
          setAll: (items) => {
            for (const item of items) values.set(item.name, item.value);
            writes.push(...items);
          },
        },
        fetcher
      );
    })());
  return Object.freeze({
    authenticate() {
      return (api ??= verify().then((caller) => caller.api));
    },
    /** The verified caller's API plus account id, for trusted server commands. */
    authenticateCaller() {
      return verify();
    },
    async respond<T>(response: NextResponse<T>): Promise<NextResponse<T>> {
      // A failed refresh can clear cookies too. Wait for its writes even when
      // the route is returning its own authentication-error response.
      await authenticated?.catch(() => {
        // Only the cookie writes matter here; the route already answered the failure.
      });
      for (const { name, value, options } of writes) response.cookies.set(name, value, options);
      response.headers.set(
        "Cache-Control",
        "private, no-cache, no-store, must-revalidate, max-age=0"
      );
      response.headers.set("CDN-Cache-Control", "no-store");
      response.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
      response.headers.set("Expires", "0");
      response.headers.set("Pragma", "no-cache");
      // A successful change may have queued member emails (phone verified,
      // staff decisions, team invites...): send them now, not at the next
      // timed run. Throttled per isolate; reads and engagement beacons never trigger it.
      if (
        options?.sendQueuedEmails !== false &&
        request.method &&
        !READ_METHODS.has(request.method)
      )
        sendQueuedEmailsSoon(response);
      return response;
    },
  });
}
