import {
  LiveCheckError,
  SMOKE_RUN_WAITS_MS,
  readLiveJson,
  retryLiveCheck,
  type LiveRetryOptions,
} from "./live-retry";

export function readinessUrl(baseUrl: string, override?: string): URL {
  const url = override ? new URL(override) : new URL("/api/health", baseUrl);
  if (!["http:", "https:"].includes(url.protocol))
    throw new LiveCheckError("Invalid health URL protocol");
  url.searchParams.set("deep", "1");
  return url;
}

/** Fixed check names, with or without an HTTP status, as the site monitor names them. */
const CHECK_NAME = /^[A-Za-z0-9 ()-]{1,80}$/;

/**
 * The site monitor's report names each check and whether it passed (never page
 * content, hosts or keys). Name the failing ones, so a failed deploy says which
 * page or check broke instead of only "503". Anything else in the body, or a
 * body that is not such a report, is never printed.
 */
async function failingCheckNames(response: Response): Promise<string> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    await response.body?.cancel().catch(() => {});
    return "";
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return "";
  }
  const checks = (body as { checks?: unknown } | null)?.checks;
  if (!Array.isArray(checks)) return "";
  return checks
    .flatMap((check: unknown) => {
      const { name, status, httpStatus } = (check ?? {}) as Record<string, unknown>;
      if (status !== "FAIL" || typeof name !== "string" || !CHECK_NAME.test(name)) return [];
      const code =
        typeof httpStatus === "number" &&
        Number.isInteger(httpStatus) &&
        httpStatus >= 0 &&
        httpStatus < 1000
          ? ` (HTTP ${httpStatus})`
          : "";
      return [`${name}${code}`];
    })
    .slice(0, 12)
    .join(", ");
}

export async function checkDeploymentHealth(
  url: URL,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const response = await fetchImpl(url, {
    redirect: "error",
    headers: { Accept: "application/json", "User-Agent": "VerifyMzansi-Deploy-Healthcheck/1.0" },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 200) {
    const failing = await failingCheckNames(response);
    throw new LiveCheckError(
      `Readiness returned HTTP ${response.status}${failing ? `; failing checks: ${failing}` : ""}`
    );
  }
  if (!response.headers.get("content-type")?.includes("application/json")) {
    await response.body?.cancel().catch(() => {});
    throw new LiveCheckError("Readiness did not return JSON (possible edge challenge)");
  }
  const body = (await readLiveJson(response, "Readiness returned malformed JSON")) as {
    status?: unknown;
    readiness?: unknown;
  } | null;
  if (body?.status !== "ok" || body?.readiness !== "ok") {
    throw new LiveCheckError("Deployment is not ready");
  }
}

/**
 * A freshly deployed worker starts cold, and the deep snapshot can exceed its
 * in-route timeout on the first requests (observed: 503 at ~2.5s cold, 200 at
 * ~0.5s warm). Retry a bounded number of times so a cold start does not roll
 * back a healthy deploy, while a persistently degraded deploy still fails.
 *
 * Attempts are spaced by SMOKE_RUN_WAITS_MS: through the site monitor each
 * attempt starts a full smoke run on a deployment that may still be cold, and
 * every wait is past the deep check's 30 s memory of a failed gateway check, so
 * each attempt reads a fresh answer (also without the monitor). A caller's own
 * `delayMs`, a number or a schedule, replaces that schedule.
 */
export async function waitForDeploymentHealth(
  url: URL,
  {
    fetchImpl = fetch,
    delayMs = SMOKE_RUN_WAITS_MS,
    ...retry
  }: LiveRetryOptions & { fetchImpl?: typeof fetch } = {}
): Promise<number> {
  return retryLiveCheck(() => checkDeploymentHealth(url, fetchImpl), { ...retry, delayMs });
}
