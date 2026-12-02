/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/utils/logger", () => ({ createLogger: () => ({ warn, error: vi.fn() }) }));

import { readCloudflareTraffic } from "./cloudflare";

const TOKEN = "synthetic-token-never-logged";
const env = {
  CF_ANALYTICS_API_TOKEN: TOKEN,
  CF_ACCOUNT_ID: "a".repeat(32),
  MEDIA_CACHE_ZONE_ID: "b".repeat(32),
};
const now = Date.parse("2026-12-01T10:00:00Z");
const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const day = (date: string, uniques: number, pageViews: number, requests: number) => ({
  dimensions: { date },
  sum: { requests, pageViews },
  uniq: { uniques },
});
const good = {
  data: {
    viewer: {
      zones: [
        {
          httpRequests1dGroups: [day("2026-11-30", 40, 100, 900), day("2026-12-01", 12, 30, 300)],
        },
      ],
      accounts: [
        {
          day: [{ sum: { requests: 250, errors: 2 } }],
          week: [{ sum: { requests: 1100, errors: 5 } }],
        },
      ],
    },
  },
  errors: null,
};

beforeEach(() => warn.mockClear());

describe("readCloudflareTraffic", () => {
  it("says not connected without the token, the account or the zone", async () => {
    const fetchImpl = json(good);
    for (const missing of ["CF_ANALYTICS_API_TOKEN", "CF_ACCOUNT_ID", "MEDIA_CACHE_ZONE_ID"])
      expect(await readCloudflareTraffic({ ...env, [missing]: undefined }, now, fetchImpl)).toEqual(
        { status: "not_connected" }
      );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads today and the last 7 days in one query", async () => {
    const fetchImpl = json(good);
    expect(await readCloudflareTraffic(env, now, fetchImpl)).toEqual({
      status: "ok",
      today: { visitors: 12, pageViews: 30, requests: 300, serverErrors: 2 },
      week: { visitors: 52, pageViews: 130, requests: 1200, serverErrors: 5 },
    });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body);
    expect(body.variables).toMatchObject({ until: "2026-12-01", since: "2026-11-25" });
  });

  it("says could not load for a refusal, a bad answer or a timeout, and never logs the token", async () => {
    expect(await readCloudflareTraffic(env, now, json({ errors: ["denied"] }, 403))).toEqual({
      status: "error",
    });
    expect(await readCloudflareTraffic(env, now, json({ data: null, errors: [{}] }))).toEqual({
      status: "error",
    });
    const timeout = vi.fn(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    expect(await readCloudflareTraffic(env, now, timeout)).toEqual({ status: "error" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    expect(warn).toHaveBeenCalledWith("Cloudflare analytics refused", { status: 403 });
  });
});
