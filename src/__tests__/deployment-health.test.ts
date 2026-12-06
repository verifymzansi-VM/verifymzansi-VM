import { describe, expect, it, vi } from "vitest";
import {
  checkDeploymentHealth,
  readinessUrl,
  waitForDeploymentHealth,
} from "../../scripts/lib/deployment-health";
import { SMOKE_RUN_WAITS_MS } from "../../scripts/lib/live-retry";
import { OPENAPI_RETRY_INTERVAL_MS } from "../lib/foundation/gateway-readiness";

const HEALTH_URL = new URL("https://example.com/api/health?deep=1");
const noSleep = () => Promise.resolve();

describe("deployment readiness retries", () => {
  it("passes once a cold-start 503 is followed by a ready response", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: "degraded" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status: "ok", readiness: "ok" }));
    await expect(waitForDeploymentHealth(HEALTH_URL, { fetchImpl, sleep: noSleep })).resolves.toBe(
      2
    );
  });

  it("fails after the bounded number of attempts when readiness never recovers", async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => Response.json({ status: "degraded" }, { status: 503 }));
    const sleep = vi.fn(noSleep);
    await expect(
      waitForDeploymentHealth(HEALTH_URL, { attempts: 3, fetchImpl, sleep })
    ).rejects.toThrow("Readiness returned HTTP 503");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("spaces attempts past the deep check's 30 s failure memory", async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => Response.json({ status: "degraded" }, { status: 503 }));
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    await expect(waitForDeploymentHealth(HEALTH_URL, { fetchImpl, sleep })).rejects.toThrow(
      "Readiness returned HTTP 503"
    );
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    const waits = sleep.mock.calls.map(([ms]) => ms);
    expect(waits).toEqual([...SMOKE_RUN_WAITS_MS]);
    expect(waits).toEqual([30_000, 30_000, 45_000, 60_000, 60_000]);
    expect(waits.every((ms) => ms >= OPENAPI_RETRY_INTERVAL_MS)).toBe(true);
  });

  it("repeats the last wait for more attempts; a caller's own delay replaces the schedule", async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => Response.json({ status: "degraded" }, { status: 503 }));
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    await expect(
      waitForDeploymentHealth(HEALTH_URL, { attempts: 8, fetchImpl, sleep })
    ).rejects.toThrow("Readiness returned HTTP 503");
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([
      30_000, 30_000, 45_000, 60_000, 60_000, 60_000, 60_000,
    ]);

    sleep.mockClear();
    await expect(
      waitForDeploymentHealth(HEALTH_URL, { attempts: 3, delayMs: 1_000, fetchImpl, sleep })
    ).rejects.toThrow("Readiness returned HTTP 503");
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1_000, 1_000]);

    fetchImpl.mockClear();
    await expect(
      waitForDeploymentHealth(HEALTH_URL, { delayMs: 60_001, fetchImpl, sleep })
    ).rejects.toThrow("Live check delay must be between 0 and 60 seconds");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("deployment readiness gate", () => {
  it("checks deep readiness for default and override URLs", () => {
    expect(readinessUrl("https://example.com").href).toBe("https://example.com/api/health?deep=1");
    expect(
      readinessUrl(
        "https://example.com",
        "https://health.example.com/api/health?deep=0"
      ).searchParams.get("deep")
    ).toBe("1");
  });

  it("accepts the actual public readiness contract without privileged diagnostic fields", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ status: "ok", readiness: "ok" }));
    await expect(
      checkDeploymentHealth(new URL("https://example.com/api/health?deep=1"), fetchImpl)
    ).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) })
    );
  });

  it.each([
    [403, "text/html", "Just a moment"],
    [200, "text/html", "Just a moment"],
    [503, "application/json", '{"status":"degraded"}'],
    [200, "application/json", '{"status":"degraded","readiness":"degraded"}'],
    [200, "application/json", '{"status":"ok"}'],
    [200, "application/json", "not JSON"],
  ])("rejects unverified response %s %s %s", async (status, type, body) => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(body, { status, headers: { "content-type": type } }));
    await expect(
      checkDeploymentHealth(new URL("https://example.com/api/health?deep=1"), fetchImpl)
    ).rejects.toThrow();
  });
  it("names the site monitor's failing checks, and nothing else from the report", async () => {
    const report = {
      status: "degraded",
      readiness: "degraded",
      scope: "live-service-smoke",
      checks: [
        { name: "Homepage", status: "PASS", httpStatus: 200, projectHosts: ["x.supabase.co"] },
        { name: "Advertising page", status: "FAIL", httpStatus: 500 },
        { name: "Deep readiness", status: "FAIL", httpStatus: 503 },
        { name: "<script>secret</script>", status: "FAIL", httpStatus: 500 },
      ],
    };
    const fetchImpl = vi.fn().mockResolvedValue(Response.json(report, { status: 503 }));
    await expect(
      checkDeploymentHealth(new URL("https://example.test/"), fetchImpl)
    ).rejects.toThrow(
      "Readiness returned HTTP 503; failing checks: Advertising page (HTTP 500), Deep readiness (HTTP 503)"
    );
  });

  it("keeps the plain reason when the failed body is not a monitor report", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        new Response("<html>oops</html>", { status: 503, headers: { "content-type": "text/html" } })
      );
    await expect(
      checkDeploymentHealth(new URL("https://example.test/"), fetchImpl)
    ).rejects.toThrow(/^Readiness returned HTTP 503$/);
  });
});
