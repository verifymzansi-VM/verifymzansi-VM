/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/utils/logger", () => ({ createLogger: () => ({ warn, error: vi.fn() }) }));

import { forgetWebVisits, readWebVisits } from "./web-analytics";

const TOKEN = "synthetic-token-never-logged";
const env = { CF_ANALYTICS_API_TOKEN: TOKEN, CF_ACCOUNT_ID: "a".repeat(32) };
/** 00:30 on 24 December in South Africa; still the 23rd in UTC. */
const now = Date.parse("2026-12-23T22:30:00Z");
const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const hour = (datetimeHour: string, visits: number, sampleInterval = 1) => ({
  sum: { visits },
  avg: { sampleInterval },
  dimensions: { datetimeHour },
});
const page = (requestPath: string, count: number) => ({ count, dimensions: { requestPath } });
const answer = (account: Record<string, unknown> = {}) => ({
  data: {
    viewer: {
      accounts: [
        {
          earlier: [hour("2026-12-01T21:00:00Z", 10, 10), hour("2026-12-01T22:00:00Z", 20, 10)],
          lately: [hour("2026-12-23T21:00:00Z", 4), hour("2026-12-23T22:00:00Z", 3)],
          pages: [
            page("/", 900),
            page("/listing/one", 50),
            page("/listing/two/", 40),
            page("/mzansi-market/", 60),
            page("/dashboard", 500),
            page("/call-this-number", 400),
            page("/constructor", 300),
          ],
          recent: [{ sum: { visits: 2 } }],
          ...account,
        },
      ],
    },
  },
  errors: null,
});

beforeEach(() => {
  warn.mockClear();
  forgetWebVisits();
});

describe("readWebVisits", () => {
  it("says not connected without the token or the account", async () => {
    const fetchImpl = json(answer());
    for (const missing of ["CF_ANALYTICS_API_TOKEN", "CF_ACCOUNT_ID"])
      expect(await readWebVisits({ ...env, [missing]: undefined }, now, fetchImpl)).toEqual({
        status: "not_connected",
      });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("puts visits on South African days and says which are estimates", async () => {
    const read = await readWebVisits(env, now, json(answer()));
    if (read.status !== "ok") throw new Error(read.status);
    expect(read).toMatchObject({ recent: 2, firstDay: "2026-09-26", since: "2026-12-01" });
    expect(read.daily).toHaveLength(90);
    expect([read.daily[66], read.daily[67], read.daily[88], read.daily[89]]).toEqual([
      10, 20, 4, 3,
    ]);
    expect([read.estimated[66], read.estimated[88]]).toEqual([true, false]);
  });

  it("names only our own public pages, and adds single posts up", async () => {
    const read = await readWebVisits(env, now, json(answer()));
    expect(read).toMatchObject({
      pages: [
        { label: "Home page", href: "/", views: 900 },
        { label: "All Market posts", href: null, views: 90 },
        { label: "Mzansi Market", href: "/mzansi-market", views: 60 },
      ],
    });
  });

  it("asks for real visitors on the public site only, up to 30 minutes and 90 days back", async () => {
    const fetchImpl = json(answer());
    await readWebVisits(env, now, fetchImpl);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const { query, variables } = JSON.parse(init.body);
    expect(
      query.match(/requestHost: "verifymzansi\.com", bot: 0, requestPath_notlike: "\/admin%"/g)
    ).toHaveLength(4);
    expect(variables).toMatchObject({
      start: "2026-09-25T22:00:00.000Z",
      week: "2026-12-17T22:00:00.000Z",
      recent: "2026-12-23T22:00:00.000Z",
      now: "2026-12-23T22:30:00.000Z",
    });
  });

  it("has no first day when nothing was recorded", async () => {
    const empty = answer({ earlier: [], lately: [], pages: [], recent: [] });
    expect(await readWebVisits(env, now, json(empty))).toMatchObject({
      status: "ok",
      recent: 0,
      since: null,
      pages: [],
    });
  });

  it("keeps an answer for a minute, because Home refreshes itself", async () => {
    const fetchImpl = json(answer());
    await readWebVisits(env, now, fetchImpl);
    await readWebVisits(env, now + 59_000, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await readWebVisits(env, now + 61_000, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("says error for a refusal, a bad answer or a timeout, and never logs the token", async () => {
    const timeout = vi.fn(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    for (const fetchImpl of [json({}, 403), json({ data: null, errors: [{}] }), timeout]) {
      forgetWebVisits();
      expect(await readWebVisits(env, now, fetchImpl)).toEqual({ status: "error" });
    }
    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
  });
});
