import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  checkLocalRateLimit,
  checkPublicReadLimit,
  checkRateLimit,
  checkSensitiveActionRateLimit,
  getClientIp,
  getClientRateLimitIdentity,
} from "./rate-limit";
import { recordSecurityEvent } from "@/lib/security/security-events";
import * as Sentry from "@sentry/nextjs";

vi.mock("@/lib/security/security-events", () => ({ recordSecurityEvent: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));

describe("rate-limit", () => {
  beforeEach(() => {
    vi.stubEnv("OTP_RATE_LIMITER_URL", "https://rate-limiter.example.com");
    vi.stubEnv("RATE_LIMITER_API_KEY", "test-api-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("checkRateLimit", () => {
    it("returns { limited: false } when OTP_RATE_LIMITER_URL is not set", async () => {
      vi.stubEnv("OTP_RATE_LIMITER_URL", "");

      const result = await checkRateLimit({ key: "test", action: "login" });
      expect(result.limited).toBe(false);
      expect(result.degraded).toBe(true);
    });

    it("fails closed when a sensitive action requires the shared rate limiter", async () => {
      vi.stubEnv("OTP_RATE_LIMITER_URL", "");

      const result = await checkRateLimit({
        key: "test",
        action: "auth:login",
        degradedMode: "block",
      });

      expect(result.limited).toBe(true);
      expect(result.degraded).toBe(true);
      expect(result.retryAfter).toBe(60);
    });

    it("returns { limited: false } when external worker returns 200", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true }));

      const result = await checkRateLimit({ key: "+27821234567", action: "otp:send" });
      expect(result.limited).toBe(false);
    });

    it("returns { limited: true } when external worker returns 429", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          status: 429,
          json: () => Promise.resolve({ retryAfter: 30 }),
        })
      );

      const result = await checkRateLimit({ key: "+27821234567", action: "otp:send" });
      expect(result.limited).toBe(true);
      expect(result.retryAfter).toBe(30);
    });

    it("records a security event for a limited answer unless the throttle is quiet", async () => {
      vi.mocked(recordSecurityEvent).mockClear();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ status: 429, json: async () => ({ retryAfter: 30 }) })
      );
      await checkRateLimit({ key: "check-1", action: "verification:identity-check-look" });
      expect(recordSecurityEvent).toHaveBeenCalledTimes(1);
      const quiet = await checkRateLimit({
        key: "check-1",
        action: "verification:identity-check-look",
        quiet: true,
      });
      expect(quiet.limited).toBe(true);
      expect(recordSecurityEvent).toHaveBeenCalledTimes(1);
    });

    it("does not log raw identifiers from rate-limit keys", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ status: 429, json: async () => ({ retryAfter: 30 }) })
      );
      await checkRateLimit({ key: "private-person@example.com", action: "auth:login" });
      expect(warn).toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain("private-person@example.com");
    });

    it("defaults retryAfter to 60 when worker does not provide it", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          status: 429,
          json: () => Promise.resolve({}),
        })
      );

      const result = await checkRateLimit({ key: "test", action: "login" });
      expect(result.limited).toBe(true);
      expect(result.retryAfter).toBe(60);
    });

    it("handles 429 json parse failure gracefully", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          status: 429,
          json: () => Promise.reject(new Error("bad json")),
        })
      );

      const result = await checkRateLimit({ key: "test", action: "login" });
      expect(result.limited).toBe(true);
      expect(result.retryAfter).toBe(60);
    });

    it("falls back to local rate limiter when fetch fails", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

      // First request should pass (local fallback allows it)
      const result = await checkRateLimit({ key: "test-ip", action: "test" });
      expect(result.limited).toBe(false);
      expect(result.degraded).toBe(true);
    });

    it("falls back to local rate limiter on non-429 HTTP errors (e.g. 500)", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 500, ok: false }));

      const result = await checkRateLimit({ key: "test-500", action: "test" });
      expect(result.limited).toBe(false);
      expect(result.degraded).toBe(true);
    });

    it("fails closed on 502 when degradedMode is block", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 502, ok: false }));

      const result = await checkRateLimit({
        key: "test-502",
        action: "billing:checkout",
        degradedMode: "block",
      });

      expect(result.limited).toBe(true);
      expect(result.degraded).toBe(true);
      expect(result.retryAfter).toBe(60);
    });

    it("fails closed on fetch errors when degradedMode is block", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

      const result = await checkRateLimit({
        key: "test-ip",
        action: "billing:checkout",
        degradedMode: "block",
      });

      expect(result.limited).toBe(true);
      expect(result.degraded).toBe(true);
      expect(result.retryAfter).toBe(60);
    });

    it("local fallback limits after exceeding threshold", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

      // Make 21 requests (local limit is 20)
      let lastResult: { limited: boolean; retryAfter?: number } = { limited: false };
      for (let i = 0; i < 21; i++) {
        lastResult = await checkRateLimit({ key: "flood-ip", action: "flood-test" });
      }

      expect(lastResult.limited).toBe(true);
      expect(lastResult.retryAfter).toBeGreaterThan(0);
    });

    it("passes deviceId in request body when provided", async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 200, ok: true });
      vi.stubGlobal("fetch", mockFetch);

      await checkRateLimit({
        key: "+27821234567",
        action: "otp:send",
        deviceId: "device-abc123",
      });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: expect.stringContaining("device-abc123"),
        })
      );
    });

    it("sends Authorization header when RATE_LIMITER_API_KEY is set", async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 200, ok: true });
      vi.stubGlobal("fetch", mockFetch);

      await checkRateLimit({ key: "test", action: "login" });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer test-api-key",
          }),
        })
      );
    });
  });

  describe("when the shared limiter is down or slow", () => {
    const abortableFetch = () =>
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
            );
          })
      );

    afterEach(() => {
      vi.useRealTimers();
    });

    it("lets a read through when the limiter is down", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
      for (let i = 0; i < 30; i++) {
        const result = await checkRateLimit({
          key: "reader",
          action: "organisation:public",
          degradedMode: "open",
        });
        expect(result).toEqual({ limited: false, degraded: true });
      }
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 503, ok: false }));
      expect(
        await checkRateLimit({
          key: "reader",
          action: "share-preview:render",
          degradedMode: "open",
        })
      ).toEqual({ limited: false, degraded: true });
    });

    it("still enforces a real limit on a read", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ status: 429, json: async () => ({ retryAfter: 9 }) })
      );
      expect(
        await checkRateLimit({ key: "reader", action: "organisation:public", degradedMode: "open" })
      ).toEqual({ limited: true, retryAfter: 9 });
    });

    it("keeps a write protected when the limiter is down", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
      expect(
        await checkRateLimit({ key: "writer", action: "contact:send", degradedMode: "block" })
      ).toEqual({ limited: true, retryAfter: 60, degraded: true });
      let local = await checkRateLimit({ key: "writer", action: "engagement:like" });
      for (let i = 0; i < 20; i++)
        local = await checkRateLimit({ key: "writer", action: "engagement:like" });
      expect(local.limited).toBe(true);
      expect(local.degraded).toBe(true);
    });

    it("gives up on a slow limiter after 1 s for a read, but waits the full time for a write", async () => {
      vi.useFakeTimers();
      vi.stubEnv("OTP_RATE_LIMITER_TIMEOUT_MS", "2500");
      vi.stubGlobal("fetch", abortableFetch());

      let read: unknown;
      const pendingRead = checkRateLimit({
        key: "slow",
        action: "billing:read",
        degradedMode: "open",
      }).then((result) => (read = result));
      await vi.advanceTimersByTimeAsync(999);
      expect(read).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await pendingRead;
      expect(read).toEqual({ limited: false, degraded: true });

      let write: unknown;
      const pendingWrite = checkRateLimit({
        key: "slow",
        action: "billing:checkout",
        degradedMode: "block",
      }).then((result) => (write = result));
      await vi.advanceTimersByTimeAsync(2499);
      expect(write).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await pendingWrite;
      expect(write).toEqual({ limited: true, retryAfter: 60, degraded: true });
    });

    it("raises one alert per outage window, not one per request", async () => {
      const start = Date.now() + 24 * 60 * 60_000;
      const now = vi.spyOn(Date, "now").mockReturnValue(start);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(Sentry.captureMessage).mockClear();
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

      for (let i = 0; i < 5; i++)
        await checkRateLimit({ key: `k${i}`, action: "organisation:public", degradedMode: "open" });
      await checkRateLimit({ key: "w", action: "contact:send", degradedMode: "block" });
      await vi.dynamicImportSettled();
      expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        "Shared rate limiter unavailable",
        expect.objectContaining({ level: "error" })
      );
      const alertLines = () =>
        errors.mock.calls.filter((call) => String(call[0]).includes("ALERT shared rate limiter"));
      expect(alertLines()).toHaveLength(1);

      now.mockReturnValue(start + 15 * 60_000);
      await checkRateLimit({ key: "later", action: "organisation:public", degradedMode: "open" });
      await vi.dynamicImportSettled();
      expect(Sentry.captureMessage).toHaveBeenCalledTimes(2);
      expect(alertLines()).toHaveLength(2);
    });
  });

  describe("checkSensitiveActionRateLimit", () => {
    it("fails closed when the shared limiter is not configured", async () => {
      vi.stubEnv("OTP_RATE_LIMITER_URL", "");

      const result = await checkSensitiveActionRateLimit("staff-1", "admin:role:assign", 5);

      expect(result.limited).toBe(true);
    });

    it("fails closed when the shared limiter is unreachable", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

      const result = await checkSensitiveActionRateLimit("staff-2", "admin:dsar:export");

      expect(result.limited).toBe(true);
    });

    it("applies the route's local limit before calling the shared limiter", async () => {
      const fetchMock = vi.fn().mockResolvedValue({ status: 200, ok: true });
      vi.stubGlobal("fetch", fetchMock);

      const first = await checkSensitiveActionRateLimit("staff-3", "admin:role:assign", 1);
      const second = await checkSensitiveActionRateLimit("staff-3", "admin:role:assign", 1);

      expect(first.limited).toBe(false);
      expect(second.limited).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("checkPublicReadLimit (visitors sharing a mobile address)", () => {
    const visit = (ip: string, browser: string) =>
      new Request("https://verifymzansi.com/mzansi-market", {
        headers: { "cf-connecting-ip": ip, "user-agent": browser },
      });

    it("gives each browser on a shared address its own read allowance", () => {
      const ip = "102.66.0.1";
      // 9 phones behind one carrier address each read 60 times a minute: the
      // old per-address limit (60) would have refused all but the first phone.
      for (let phone = 0; phone < 9; phone++)
        for (let read = 0; read < 60; read++)
          expect(checkPublicReadLimit(visit(ip, `phone-${phone}`), "test:read", 60).limited).toBe(
            false
          );
      // One browser past its own 60 is refused; the others go on.
      expect(checkPublicReadLimit(visit(ip, "phone-0"), "test:read", 60).limited).toBe(true);
      expect(checkPublicReadLimit(visit(ip, "phone-9"), "test:read", 60).limited).toBe(false);
    });

    it("caps the whole address at 10 browsers' allowance, so new headers cannot lift a scraper", () => {
      const ip = "102.66.0.2";
      for (let read = 0; read < 600; read++)
        expect(checkPublicReadLimit(visit(ip, `fake-${read}`), "test:cap", 60).limited).toBe(false);
      const refused = checkPublicReadLimit(visit(ip, "fake-new"), "test:cap", 60);
      expect(refused.limited).toBe(true);
      expect(refused.retryAfter).toBeGreaterThan(0);
      // Another address is unaffected.
      expect(checkPublicReadLimit(visit("102.66.0.3", "fake-new"), "test:cap", 60).limited).toBe(
        false
      );
    });

    it("refuses an address at its ceiling before making a per-browser bucket", () => {
      vi.useFakeTimers();
      try {
        const ip = "102.66.0.5";
        for (let read = 0; read < 600; read++)
          expect(checkPublicReadLimit(visit(ip, `fill-${read}`), "test:first", 60).limited).toBe(
            false
          );
        // Just before the address's minute ends, one browser is refused 61
        // times by the address ceiling alone.
        vi.advanceTimersByTime(59_000);
        for (let read = 0; read < 61; read++)
          expect(checkPublicReadLimit(visit(ip, "late"), "test:first", 60).limited).toBe(true);
        // Once the address's minute is over, that browser starts fresh: the
        // refusals above counted nothing against a bucket of its own.
        vi.advanceTimersByTime(2_000);
        expect(checkPublicReadLimit(visit(ip, "late"), "test:first", 60).limited).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("leaves write limits per address: a new browser on the same address is still refused", () => {
      const ip = "102.66.0.4";
      for (let write = 0; write < 5; write++)
        expect(checkLocalRateLimit(ip, "test:write", 5).limited).toBe(false);
      expect(checkLocalRateLimit(ip, "test:write", 5).limited).toBe(true);
    });
  });

  describe("getClientIp", () => {
    it("returns the same key and IP when cf-connecting-ip is present", () => {
      const request = new Request("https://example.com", {
        headers: {
          "cf-connecting-ip": "1.2.3.4",
          "user-agent": "Mozilla/5.0",
        },
      });

      expect(getClientRateLimitIdentity(request)).toEqual({
        key: "1.2.3.4",
        source: "cf-connecting-ip",
        ip: "1.2.3.4",
      });
    });

    it("falls back to a fingerprint key when no IP headers are present", () => {
      const request = new Request("https://example.com", {
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
          "accept-language": "en-ZA,en;q=0.9",
          host: "verifymzansi.com",
        },
      });

      expect(getClientRateLimitIdentity(request)).toMatchObject({
        source: "fingerprint",
      });
      expect(getClientRateLimitIdentity(request).key).toMatch(/^fp:[0-9a-f]{8}$/);
      expect(getClientIp(request)).toBe("unknown");
    });

    it("prefers cf-connecting-ip", () => {
      const request = new Request("https://example.com", {
        headers: {
          "cf-connecting-ip": "1.2.3.4",
          "x-forwarded-for": "5.6.7.8",
          "x-real-ip": "9.10.11.12",
        },
      });
      expect(getClientIp(request)).toBe("1.2.3.4");
    });

    it("falls back to x-forwarded-for first entry", () => {
      const request = new Request("https://example.com", {
        headers: {
          "x-forwarded-for": "5.6.7.8, 10.0.0.1",
          "x-real-ip": "9.10.11.12",
        },
      });
      expect(getClientIp(request)).toBe("5.6.7.8");
    });

    it("falls back to x-real-ip", () => {
      const request = new Request("https://example.com", {
        headers: { "x-real-ip": "9.10.11.12" },
      });
      expect(getClientIp(request)).toBe("9.10.11.12");
    });

    it("returns 'unknown' when no IP headers present", () => {
      const request = new Request("https://example.com");
      expect(getClientRateLimitIdentity(request)).toEqual({ key: "unknown", source: "unknown" });
      expect(getClientIp(request)).toBe("unknown");
    });
  });

  describe("RATE_LIMITER service binding", () => {
    it("uses env.RATE_LIMITER.fetch inside Cloudflare Workers instead of public fetch", async () => {
      const bindingFetch = vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      const publicFetch = vi.fn();
      vi.stubGlobal("fetch", publicFetch);
      vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
      vi.doMock("@opennextjs/cloudflare", () => ({
        getCloudflareContext: vi.fn().mockResolvedValue({
          env: { RATE_LIMITER: { fetch: bindingFetch } },
        }),
      }));

      try {
        const result = await checkRateLimit({ key: "198.51.100.1", action: "auth:login" });
        expect(result).toEqual({ limited: false });
        expect(bindingFetch).toHaveBeenCalledWith(
          "https://rate-limiter.internal/",
          expect.objectContaining({ method: "POST" })
        );
        expect(publicFetch).not.toHaveBeenCalled();
      } finally {
        vi.doUnmock("@opennextjs/cloudflare");
        vi.unstubAllGlobals();
      }
    });

    it("reads RATE_LIMITER synchronously from __cloudflare-context__ and cancels unread response bodies", async () => {
      const cancel = vi.fn().mockResolvedValue(undefined);
      const bindingFetch = vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        body: { cancel },
      });
      const publicFetch = vi.fn();
      vi.stubGlobal("fetch", publicFetch);
      vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
      const ctxSym = Symbol.for("__cloudflare-context__");
      const globalRecord = globalThis as Record<PropertyKey, unknown>;
      const prevCtx = globalRecord[ctxSym];
      globalRecord[ctxSym] = { env: { RATE_LIMITER: { fetch: bindingFetch } } };

      try {
        const result = await checkRateLimit({ key: "198.51.100.2", action: "auth:login" });
        expect(result).toEqual({ limited: false });
        expect(bindingFetch).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(publicFetch).not.toHaveBeenCalled();
      } finally {
        if (prevCtx === undefined) delete globalRecord[ctxSym];
        else globalRecord[ctxSym] = prevCtx;
        vi.unstubAllGlobals();
      }
    });
  });
});
