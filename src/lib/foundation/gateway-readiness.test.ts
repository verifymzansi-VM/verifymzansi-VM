/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OPENAPI_CHECK_INTERVAL_MS,
  OPENAPI_IN_FLIGHT_LIMIT_MS,
  OPENAPI_RETRY_INTERVAL_MS,
  resetFoundationGatewayCache,
  verifyFoundationGateway,
  verifyFoundationGatewayThrottled,
} from "./gateway-readiness";

const environment = {
  FOUNDATION_SUPABASE_URL: "https://gntzjtuncsyefujajmjy.supabase.co",
  FOUNDATION_PROJECT_REF: "gntzjtuncsyefujajmjy",
  FOUNDATION_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic_readiness",
  NEXT_PUBLIC_SUPABASE_URL: "https://gntzjtuncsyefujajmjy.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_synthetic_readiness",
  FOUNDATION_SUPABASE_SECRET_KEY: "sb_secret_synthetic_readiness_credential",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_readiness_credential",
};
const spec = { swagger: "2.0", paths: { "/": {}, "/rpc/run_retention": {} }, definitions: {} };
const terms = {
  version: "posting-v1",
  document_hash: "a".repeat(43),
  document_path: "/terms/versions/posting-v1",
};
function gateway(override?: (url: URL, init: RequestInit) => Response | undefined) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const custom = override?.(url, init!);
    if (custom) return custom;
    const headers = new Headers(init?.headers);
    if (headers.get("Accept-Profile") !== "api")
      return Response.json({ code: "PGRST106" }, { status: 406 });
    if (url.pathname === "/rest/v1/") {
      if (headers.get("apikey") !== environment.FOUNDATION_SUPABASE_SECRET_KEY)
        return Response.json({ message: "Secret API key required" }, { status: 401 });
      return Response.json(spec);
    }
    return Response.json(terms);
  });
}
describe("hosted foundation readiness", () => {
  it("verifies an actual public read and secret-only OpenAPI without writes or bearer secrets", async () => {
    const fetcher = gateway();
    await expect(verifyFoundationGateway(environment, fetcher)).resolves.toEqual({
      serviceOpenapi: spec,
    });
    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const [input, init] of fetcher.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error" });
      expect(init?.method).toBeUndefined();
      expect(init?.body).toBeUndefined();
      expect(headers.has("Authorization")).toBe(false);
      if (String(input).endsWith("/rest/v1/"))
        expect(headers.get("apikey")).toBe(environment.FOUNDATION_SUPABASE_SECRET_KEY);
    }
  });
  it("rejects mixed project configuration before any request", async () => {
    const fetcher = gateway();
    await expect(
      verifyFoundationGateway(
        { ...environment, NEXT_PUBLIC_SUPABASE_URL: "https://tnygdgormnofpgjknlhr.supabase.co" },
        fetcher
      )
    ).rejects.toThrow("approved London project");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([200, 401, 403, 404, 500])(
    "rejects hidden-schema response %s rather than mistaking it for isolation",
    async (status) => {
      const fetcher = gateway((_url, init) =>
        new Headers(init.headers).get("Accept-Profile") === "private"
          ? Response.json({ code: "not_PGRST106" }, { status })
          : undefined
      );
      await expect(verifyFoundationGateway(environment, fetcher)).rejects.toThrow(
        "Only the foundation API schema"
      );
    }
  );
  it.each([null, {}, { ...terms, document_hash: "invalid" }])(
    "rejects missing or malformed public terms %j",
    async (body) => {
      const fetcher = gateway((url, init) =>
        url.pathname.endsWith("/rpc/get_current_posting_terms") &&
        new Headers(init.headers).get("Accept-Profile") === "api"
          ? Response.json(body)
          : undefined
      );
      await expect(verifyFoundationGateway(environment, fetcher)).rejects.toThrow();
    }
  );
  it("rejects tables exposed alongside the RPC surface", async () => {
    const fetcher = gateway((url) =>
      url.pathname === "/rest/v1/"
        ? Response.json({ ...spec, paths: { ...spec.paths, "/profiles": {} } })
        : undefined
    );
    await expect(verifyFoundationGateway(environment, fetcher)).rejects.toThrow("functions only");
  });
  it("does not echo credential or provider bodies on authentication failure", async () => {
    const fetcher = gateway(() =>
      Response.json({ message: environment.FOUNDATION_SUPABASE_SECRET_KEY }, { status: 401 })
    );
    try {
      await verifyFoundationGateway(environment, fetcher);
      expect.fail("Expected rejection");
    } catch (error) {
      expect(String(error)).not.toContain(environment.FOUNDATION_SUPABASE_SECRET_KEY);
      expect(String(error)).toContain("credential check failed");
    }
  });
});

const rootCalls = (fetcher: { mock: { calls: [RequestInfo | URL, RequestInit?][] } }) =>
  fetcher.mock.calls.filter(([input]) => new URL(String(input)).pathname === "/rest/v1/").length;

describe("throttled foundation readiness for the deep health check", () => {
  beforeEach(() => {
    resetFoundationGatewayCache();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T08:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    resetFoundationGatewayCache();
  });

  it("does not fetch the OpenAPI root again within 15 minutes, but still runs the cheap checks", async () => {
    const fetcher = gateway();
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).resolves.toEqual({
      serviceOpenapi: spec,
    });
    expect(fetcher).toHaveBeenCalledTimes(6);
    vi.advanceTimersByTime(OPENAPI_CHECK_INTERVAL_MS - 1);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).resolves.toEqual({
      serviceOpenapi: spec,
    });
    expect(rootCalls(fetcher)).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(11);
  });

  it("fetches the OpenAPI root again after 15 minutes", async () => {
    const fetcher = gateway();
    await verifyFoundationGatewayThrottled(environment, fetcher);
    vi.advanceTimersByTime(OPENAPI_CHECK_INTERVAL_MS);
    await verifyFoundationGatewayThrottled(environment, fetcher);
    expect(rootCalls(fetcher)).toBe(2);
  });

  it("still fails the cheap checks on every call while the OpenAPI result is cached", async () => {
    let hiddenOpen = false;
    const fetcher = gateway((_url, init) =>
      hiddenOpen && new Headers(init.headers).get("Accept-Profile") === "public"
        ? Response.json([], { status: 200 })
        : undefined
    );
    await verifyFoundationGatewayThrottled(environment, fetcher);
    hiddenOpen = true;
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "Only the foundation API schema"
    );
    expect(rootCalls(fetcher)).toBe(1);
  });

  it("retries a failed OpenAPI check after 60 seconds but not before, reporting the last failure meanwhile", async () => {
    let broken = true;
    const fetcher = gateway((url) =>
      broken && url.pathname === "/rest/v1/"
        ? Response.json({ ...spec, paths: { ...spec.paths, "/profiles": {} } })
        : undefined
    );
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "functions only"
    );
    broken = false;
    vi.advanceTimersByTime(OPENAPI_RETRY_INTERVAL_MS - 1);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "functions only"
    );
    expect(rootCalls(fetcher)).toBe(1);
    vi.advanceTimersByTime(1);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).resolves.toEqual({
      serviceOpenapi: spec,
    });
    expect(rootCalls(fetcher)).toBe(2);
  });

  it("does not keep a stale good result once a later OpenAPI check fails", async () => {
    let broken = false;
    const fetcher = gateway((url) =>
      broken && url.pathname === "/rest/v1/"
        ? Response.json({ message: "unavailable" }, { status: 503 })
        : undefined
    );
    await verifyFoundationGatewayThrottled(environment, fetcher);
    broken = true;
    vi.advanceTimersByTime(OPENAPI_CHECK_INTERVAL_MS);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "credential check failed"
    );
    vi.advanceTimersByTime(OPENAPI_RETRY_INTERVAL_MS - 1);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "credential check failed"
    );
    expect(rootCalls(fetcher)).toBe(2);
  });

  it("shares one in-flight OpenAPI fetch between concurrent callers", async () => {
    const fetcher = gateway();
    const results = await Promise.all([
      verifyFoundationGatewayThrottled(environment, fetcher),
      verifyFoundationGatewayThrottled(environment, fetcher),
      verifyFoundationGatewayThrottled(environment, fetcher),
    ]);
    expect(results).toEqual([
      { serviceOpenapi: spec },
      { serviceOpenapi: spec },
      { serviceOpenapi: spec },
    ]);
    expect(rootCalls(fetcher)).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(1 + 3 * 5);
  });

  it("shares one rejected OpenAPI fetch between concurrent callers", async () => {
    const fetcher = gateway((url) =>
      url.pathname === "/rest/v1/"
        ? Response.json({ ...spec, paths: { ...spec.paths, "/profiles": {} } })
        : undefined
    );
    const results = await Promise.allSettled([
      verifyFoundationGatewayThrottled(environment, fetcher),
      verifyFoundationGatewayThrottled(environment, fetcher),
      verifyFoundationGatewayThrottled(environment, fetcher),
    ]);
    for (const result of results) {
      expect(result.status).toBe("rejected");
      expect(String((result as PromiseRejectedResult).reason)).toContain("functions only");
    }
    expect(rootCalls(fetcher)).toBe(1);
  });

  it("gives the OpenAPI root request its own deadline", async () => {
    const fetcher = gateway();
    await verifyFoundationGatewayThrottled(environment, fetcher);
    const root = fetcher.mock.calls.find(
      ([input]) => new URL(String(input)).pathname === "/rest/v1/"
    );
    expect(root?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("drops an OpenAPI fetch that never settles and retries under the failure rule", async () => {
    let hang = true;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (hang && new URL(String(input)).pathname === "/rest/v1/")
        return new Promise<Response>(() => {});
      return gateway()(input, init);
    });
    // The first caller's request ends without the fetch ever settling.
    void verifyFoundationGatewayThrottled(environment, fetcher).catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    hang = false;
    vi.advanceTimersByTime(OPENAPI_IN_FLIGHT_LIMIT_MS);
    // Abandoned: reported as failed, not waited on, and not fetched again yet.
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).rejects.toThrow(
      "credential check failed"
    );
    expect(rootCalls(fetcher)).toBe(1);
    vi.advanceTimersByTime(OPENAPI_RETRY_INTERVAL_MS - OPENAPI_IN_FLIGHT_LIMIT_MS);
    await expect(verifyFoundationGatewayThrottled(environment, fetcher)).resolves.toEqual({
      serviceOpenapi: spec,
    });
    expect(rootCalls(fetcher)).toBe(2);
  });

  it("starts a fresh cache when the project URL changes", async () => {
    const stagingUrl = "https://vgplszqfcmdskwseoyam.supabase.co";
    const staging = {
      ...environment,
      ENVIRONMENT: "staging",
      FOUNDATION_SUPABASE_URL: stagingUrl,
      FOUNDATION_PROJECT_REF: "vgplszqfcmdskwseoyam",
      NEXT_PUBLIC_SUPABASE_URL: stagingUrl,
    };
    const fetcher = gateway();
    await verifyFoundationGatewayThrottled(environment, fetcher);
    await verifyFoundationGatewayThrottled(staging, fetcher);
    await verifyFoundationGatewayThrottled(staging, fetcher);
    expect(rootCalls(fetcher)).toBe(2);
  });

  it("leaves the release check uncached: it fetches the OpenAPI root every time", async () => {
    const fetcher = gateway();
    await verifyFoundationGatewayThrottled(environment, fetcher);
    await verifyFoundationGateway(environment, fetcher);
    await verifyFoundationGateway(environment, fetcher);
    expect(rootCalls(fetcher)).toBe(3);
  });
});
