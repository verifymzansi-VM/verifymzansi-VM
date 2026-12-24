import "server-only";

/** Waits before the second and third try when Auth answers "too many
 * requests", plus up to as much again so waiting requests spread out. */
const RETRY_WAITS_MS = [250, 750];

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function isTokenRequest(request: Parameters<typeof fetch>[0]) {
  const url = new URL(request instanceof Request ? request.url : String(request));
  return (
    url.pathname === "/auth/v1/token" &&
    ["refresh_token", "pkce"].includes(url.searchParams.get("grant_type") ?? "")
  );
}

/**
 * A fetch for Auth's session renewal and sign-in link exchange. The server
 * asks Auth for everybody, so in a busy moment Auth can answer 429 to a member
 * who did nothing wrong. Auth refuses before it looks at the request, so
 * asking again is safe: twice more, about a second apart in all. `busy()` says
 * whether the last answer was still 429, which is never proof that a session
 * has ended. Every other request and answer passes through unchanged, password
 * sign-ins included.
 */
export function createBusyRetryFetch(fetcher: typeof fetch) {
  let busy = false;
  const retrying: typeof fetch = async (request, init) => {
    let response = await fetcher(request, init);
    if (!isTokenRequest(request)) return response;
    for (const wait of RETRY_WAITS_MS) {
      if (response.status !== 429) break;
      await pause(wait + Math.random() * wait);
      response = await fetcher(request, init);
    }
    busy = response.status === 429;
    return response;
  };
  return { fetch: retrying, busy: () => busy };
}
