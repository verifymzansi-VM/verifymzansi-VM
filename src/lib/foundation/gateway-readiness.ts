import { verifyFoundationDeploymentConnection } from "./deployment-connection";
import { parseFoundationPostingTerms } from "./posting-terms";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";

type GatewayResult = { response: Response; body: unknown };
const HIDDEN_SCHEMAS = ["public", "private", "internal", "graphql_public"];

function gatewayRequester(
  environment: Readonly<Record<string, string | undefined>>,
  fetcher: typeof fetch
) {
  const connection = verifyFoundationDeploymentConnection(environment);
  const request = async (
    path: string,
    key: string,
    schema: string,
    signal?: AbortSignal
  ): Promise<GatewayResult> => {
    const response = await fetcher(`${connection.url}/rest/v1/${path}`, {
      ...(signal ? { signal } : {}),
      headers: {
        apikey: key,
        Accept: path ? "application/json" : "application/openapi+json",
        "Accept-Profile": schema,
      },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    // Keep provider bodies, keys, and returned data out of error messages.
    const body: unknown = await response.json().catch(() => null);
    return { response, body };
  };
  return { connection, request, secret: environment.FOUNDATION_SUPABASE_SECRET_KEY! };
}

function assertPublicRead(publicRead: GatewayResult) {
  if (!publicRead.response.ok || !parseFoundationPostingTerms(publicRead.body))
    throw new Error("Foundation public API read or publishable credential check failed");
}

/** Returns the OpenAPI body after checking that only functions are exposed. */
function assertServiceOpenapi(service: GatewayResult): unknown {
  if (!service.response.ok || !service.body || typeof service.body !== "object")
    throw new Error("Foundation service API exposure or credential check failed");
  const spec = service.body as { swagger?: unknown; paths?: unknown; definitions?: unknown };
  if (
    spec.swagger !== "2.0" ||
    !spec.paths ||
    typeof spec.paths !== "object" ||
    Array.isArray(spec.paths) ||
    !Object.keys(spec.paths).some((path) => path.startsWith("/rpc/")) ||
    Object.keys(spec.paths).some((path) => path !== "/" && !path.startsWith("/rpc/")) ||
    Object.keys(spec.definitions ?? {}).length !== 0
  )
    throw new Error("Foundation service API must expose functions only");
  return service.body;
}

function assertHiddenSchemas(hidden: GatewayResult[]) {
  for (const { response, body } of hidden) {
    if (
      response.status !== 406 ||
      !body ||
      typeof body !== "object" ||
      !("code" in body) ||
      body.code !== "PGRST106"
    )
      throw new Error("Only the foundation API schema may be exposed");
  }
}

/** Read-only gateway checks. Never use a publishable key for the OpenAPI root:
 * hosted Supabase restricts that endpoint to secret keys. Anonymous readiness
 * must execute an actual public read instead. No sessions or user rows are read.
 * This always runs every check, the OpenAPI root included, because release
 * verification relies on it. The website health check uses
 * verifyFoundationGatewayThrottled instead. */
export async function verifyFoundationGateway(
  environment: Readonly<Record<string, string | undefined>>,
  fetcher: typeof fetch = createTimeoutFetch()
) {
  const { connection, request, secret } = gatewayRequester(environment, fetcher);
  const [publicRead, service, ...hidden] = await Promise.all([
    request("rpc/get_current_posting_terms", connection.publishableKey, "api"),
    request("", secret, "api"),
    ...HIDDEN_SCHEMAS.map((schema) => request("rpc/get_current_posting_terms", secret, schema)),
  ]);
  assertPublicRead(publicRead);
  const serviceOpenapi = assertServiceOpenapi(service);
  assertHiddenSchemas(hidden);
  return { serviceOpenapi };
}

/** A good OpenAPI root check is reused for this long. */
export const OPENAPI_CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** A failed OpenAPI root check is retried no sooner than this. Shorter than
 * the deploy gate's retry window, so one transient error cannot fail it. */
export const OPENAPI_RETRY_INTERVAL_MS = 30 * 1000;
/** Deadline for the OpenAPI root request itself, under the health route's own
 * 5 s answer deadline. */
const OPENAPI_REQUEST_TIMEOUT_MS = 4 * 1000;
/** An in-flight root check older than this is treated as failed. On Workers a
 * request that ends first cancels the fetch and its timer, so the shared
 * promise may never settle. */
export const OPENAPI_IN_FLIGHT_LIMIT_MS = 20 * 1000;

type InFlight = { promise: Promise<unknown>; startedAt: number };
type OpenapiState = {
  url: string;
  good?: { body: unknown; checkedAt: number };
  failure?: { error: unknown; failedAt: number };
  inFlight?: InFlight;
};
let openapiState: OpenapiState | undefined;

/** Forget the cached OpenAPI root result (used by tests). */
export function resetFoundationGatewayCache() {
  openapiState = undefined;
}

function throttledOpenapi(url: string, run: () => Promise<unknown>): Promise<unknown> {
  if (openapiState?.url !== url) openapiState = { url };
  const state = openapiState;
  const now = Date.now();
  if (state.good && now - state.good.checkedAt < OPENAPI_CHECK_INTERVAL_MS)
    return Promise.resolve(state.good.body);
  if (state.inFlight) {
    if (now - state.inFlight.startedAt < OPENAPI_IN_FLIGHT_LIMIT_MS) return state.inFlight.promise;
    // Abandoned: drop it and count it as a failure from when it started.
    state.good = undefined;
    state.failure = {
      error: new Error("Foundation service API exposure or credential check failed"),
      failedAt: state.inFlight.startedAt,
    };
    state.inFlight = undefined;
  }
  if (state.failure && now - state.failure.failedAt < OPENAPI_RETRY_INTERVAL_MS)
    return Promise.reject(state.failure.error);
  const entry: InFlight = { promise: Promise.resolve(), startedAt: now };
  // A settlement that arrives after the entry was dropped changes nothing.
  const current = () => state.inFlight === entry;
  entry.promise = run().then(
    (body) => {
      if (current()) {
        state.good = { body, checkedAt: Date.now() };
        state.failure = undefined;
        state.inFlight = undefined;
      }
      return body;
    },
    (error: unknown) => {
      if (current()) {
        state.good = undefined;
        state.failure = { error, failedAt: Date.now() };
        state.inFlight = undefined;
      }
      throw error;
    }
  );
  state.inFlight = entry;
  return entry.promise;
}

/** The same checks as verifyFoundationGateway, for the deep health check. The
 * OpenAPI root request makes PostgREST introspect every function, which is
 * costly, so it runs at most once per OPENAPI_CHECK_INTERVAL_MS and its last
 * good body is reused. A failure is never cached as good: it is retried no
 * sooner than OPENAPI_RETRY_INTERVAL_MS, and until then the last failure is
 * reported. Concurrent callers share one in-flight root request, which has its
 * own OPENAPI_REQUEST_TIMEOUT_MS deadline and is treated as failed once older
 * than OPENAPI_IN_FLIGHT_LIMIT_MS. The public
 * read and the hidden-schema probes run on every call. */
export async function verifyFoundationGatewayThrottled(
  environment: Readonly<Record<string, string | undefined>>,
  fetcher: typeof fetch = createTimeoutFetch()
) {
  const { connection, request, secret } = gatewayRequester(environment, fetcher);
  const openapi = throttledOpenapi(connection.url, async () =>
    assertServiceOpenapi(
      await request("", secret, "api", AbortSignal.timeout(OPENAPI_REQUEST_TIMEOUT_MS))
    )
  );
  const [publicRead, service, ...hidden] = await Promise.all([
    request("rpc/get_current_posting_terms", connection.publishableKey, "api"),
    openapi.then(
      (body) => ({ ok: true as const, body }),
      (error: unknown) => ({ ok: false as const, error })
    ),
    ...HIDDEN_SCHEMAS.map((schema) => request("rpc/get_current_posting_terms", secret, schema)),
  ]);
  assertPublicRead(publicRead);
  if (!service.ok) throw service.error;
  assertHiddenSchemas(hidden);
  return { serviceOpenapi: service.body };
}
