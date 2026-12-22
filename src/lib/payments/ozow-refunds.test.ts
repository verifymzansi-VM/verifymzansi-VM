/** @vitest-environment node */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Synthetic settings only: no real Ozow key, and every request below is
// answered by a fake fetch. Nothing in this file can reach Ozow.
const envMap: Record<string, string> = { OZOW_ENV: "staging" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config/env", () => ({ env: vi.fn((key: string) => envMap[key] ?? "") }));
const logged = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));
vi.mock("@/lib/utils/logger", () => ({ createLogger: () => logged }));

const TX = "497f6eca-6276-4993-bfeb-53cbbbba6f08";
const REFUND = "b1fa5055-19c5-41ab-86dd-15272d103455";
const KEY = "vm-refund-11111111-2222-4333-8444-555555555555";
const environment = {
  OZOW_API_REFUNDS_ENABLED: "true",
  OZOW_REFUND_CLIENT_ID: "synthetic-refund-client",
  OZOW_REFUND_CLIENT_SECRET: "synthetic-refund-secret",
  OZOW_SITE_CODE: "SYN-001",
};
const refundBody = (overrides: Record<string, unknown> = {}) => ({
  links: { self: `https://stagingone.ozow.com/v1/refunds/${REFUND}` },
  id: REFUND,
  transactionId: TX,
  amount: { currency: "ZAR", value: 69 },
  requested: "2026-11-13T09:30:00Z",
  status: "Pending",
  realTimePayment: false,
  ...overrides,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const token = (init?: RequestInit) =>
  json({ access_token: "synthetic-token", expires_in: init ? 3600 : 0 });

async function load() {
  vi.resetModules();
  return import("./ozow-refunds");
}
function fakeFetch(...answers: Array<Response | Error>) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/token")) return token(init);
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
const sent = (fetcher: ReturnType<typeof fakeFetch>) =>
  fetcher.mock.calls.filter(([input]) => !String(input).endsWith("/v1/token"));

const mockSetting = process.env.ENABLE_MOCK_OZOW;
beforeEach(() => {
  delete process.env.ENABLE_MOCK_OZOW;
});
afterAll(() => {
  if (mockSetting === undefined) delete process.env.ENABLE_MOCK_OZOW;
  else process.env.ENABLE_MOCK_OZOW = mockSetting;
});
afterEach(() => vi.unstubAllGlobals());

describe("the switch", () => {
  it("is on only for the exact value 'true' with the refund key set", async () => {
    const { ozowApiRefundsEnabled } = await load();
    expect(ozowApiRefundsEnabled(environment)).toBe(true);
    for (const value of ["TRUE", "1", "yes", " true", "", undefined])
      expect(ozowApiRefundsEnabled({ ...environment, OZOW_API_REFUNDS_ENABLED: value })).toBe(
        false
      );
    expect(ozowApiRefundsEnabled({ ...environment, OZOW_REFUND_CLIENT_SECRET: "" })).toBe(false);
    // The payment key never stands in for the refund key.
    expect(
      ozowApiRefundsEnabled({
        OZOW_API_REFUNDS_ENABLED: "true",
        OZOW_CLIENT_ID: "payment-client",
        OZOW_CLIENT_SECRET: "payment-secret",
      })
    ).toBe(false);
  });

  it("stays off with mock Ozow", async () => {
    process.env.ENABLE_MOCK_OZOW = "true";
    const { ozowApiRefundsEnabled } = await load();
    expect(ozowApiRefundsEnabled(environment)).toBe(false);
  });
});

describe("reading Ozow's refunds", () => {
  it("reads statuses as text or numbers and refuses anything else", async () => {
    const { readOzowRefundStatus } = await load();
    expect(readOzowRefundStatus("complete")).toBe("Complete");
    expect(readOzowRefundStatus(1)).toBe("Complete");
    expect(readOzowRefundStatus("5")).toBe("Returned");
    expect(readOzowRefundStatus(-2)).toBe("PendingInvestigation");
    expect(readOzowRefundStatus("Refunded")).toBeNull();
    expect(readOzowRefundStatus(9)).toBeNull();
  });

  it("keeps exact cents and refuses partial cents, other currencies or ids", async () => {
    const { readOzowRefund, randsToCents } = await load();
    expect(randsToCents(69)).toBe(6900);
    expect(randsToCents("1035.5")).toBe(103550);
    expect(randsToCents(24.999)).toBeNull();
    expect(randsToCents(-1)).toBeNull();
    expect(readOzowRefund(refundBody())).toMatchObject({
      refundId: REFUND,
      transactionId: TX,
      amountCents: 6900,
      status: "Pending",
    });
    expect(readOzowRefund(refundBody({ amount: { currency: "USD", value: 69 } }))).toBeNull();
    expect(readOzowRefund(refundBody({ id: "not-a-refund" }))).toBeNull();
    expect(readOzowRefund(refundBody({ status: "Refunded" }))).toBeNull();
  });
});

describe("sending a refund", () => {
  const send = {
    transactionId: TX,
    amountCents: 6900,
    reason: "VerifyMzansi refund: duplicate",
    idempotencyKey: KEY,
  };

  it("posts once with the record's Idempotency-Key and the refunds scope", async () => {
    const fetcher = fakeFetch(json([refundBody()]));
    const { createOzowRefundClient } = await load();
    const result = await createOzowRefundClient({ environment }).create(send);
    expect(result).toMatchObject({
      outcome: "accepted",
      fact: { refundId: REFUND, amountCents: 6900 },
    });
    const [url, init] = sent(fetcher)[0] as [URL, RequestInit];
    expect(String(url)).toBe("https://stagingone.ozow.com/v1/refunds");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe(KEY);
    // Ozow's "Request refunds" takes a list: always exactly one refund.
    expect(JSON.parse(String(init.body))).toEqual([
      {
        transactionId: TX,
        amount: { currency: "ZAR", value: 69 },
        reason: "VerifyMzansi refund: duplicate",
        realTimePayment: false,
      },
    ]);
    const tokenCall = fetcher.mock.calls.find(([input]) => String(input).endsWith("/v1/token"));
    const form = new URLSearchParams(String((tokenCall?.[1] as RequestInit).body));
    expect(form.get("scope")).toBe("refunds");
    expect(form.get("client_id")).toBe("synthetic-refund-client");
    expect(sent(fetcher)).toHaveLength(1);
  });

  it("posts once: a lost answer or a server error is unknown, never retried here", async () => {
    let fetcher = fakeFetch(new Error("network"));
    let mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).create(send)).toEqual({
      outcome: "unknown",
      status: null,
    });
    expect(sent(fetcher)).toHaveLength(1);
    fetcher = fakeFetch(json({ title: "busy" }, 503));
    mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).create(send)).toEqual({
      outcome: "unknown",
      status: 503,
    });
    expect(sent(fetcher)).toHaveLength(1);
  });

  it("sends the same request again only after an expired token (401: Ozow did nothing)", async () => {
    const fetcher = fakeFetch(json({}, 401), json(refundBody(), 201));
    const { createOzowRefundClient } = await load();
    expect(await createOzowRefundClient({ environment }).create(send)).toMatchObject({
      outcome: "accepted",
    });
    const keys = sent(fetcher).map(
      ([, init]) => ((init as RequestInit).headers as Record<string, string>)["Idempotency-Key"]
    );
    expect(keys).toEqual([KEY, KEY]);
  });

  it("reports a refusal only when Ozow refused (nothing made)", async () => {
    fakeFetch(json({ title: "Bad request" }, 400));
    const { createOzowRefundClient } = await load();
    expect(await createOzowRefundClient({ environment }).create(send)).toEqual({
      outcome: "refused",
      failureReason: "ozow_refused",
      status: 400,
    });
    fakeFetch(json({ title: "Forbidden" }, 403));
    const again = await load();
    expect(await again.createOzowRefundClient({ environment }).create(send)).toMatchObject({
      outcome: "refused",
      failureReason: "ozow_auth",
    });
  });

  it("logs why Ozow refused, with the Correlation-Id it sent, and never the payer", async () => {
    logged.warn.mockClear();
    const fetcher = fakeFetch(
      json(
        {
          id: "c47a2e08-9b31-4f6d-85a0-7e2c1d9f3b56",
          code: "Forbidden",
          title: "Forbidden",
          detail: "The token does not carry the refunds scope.",
          meta: { correlationId: "ozow-corr-1" },
        },
        403
      )
    );
    const { createOzowRefundClient } = await load();
    expect(await createOzowRefundClient({ environment }).create(send)).toEqual({
      outcome: "refused",
      failureReason: "ozow_auth",
      status: 403,
    });
    const headers = (sent(fetcher)[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers["Correlation-Id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers["X-Correlation-ID"]).toBe(headers["Correlation-Id"]);
    expect(logged.warn).toHaveBeenCalledWith("Ozow refused a refund call", {
      operation: "create",
      status: 403,
      ozowErrorCode: "Forbidden",
      title: "Forbidden",
      detail: "The token does not carry the refunds scope.",
      correlationId: "ozow-corr-1",
    });
  });

  it("logs a refusal with no readable body by status and its own Correlation-Id", async () => {
    logged.warn.mockClear();
    const fetcher = fakeFetch(new Response("<html>denied</html>", { status: 403 }));
    const { createOzowRefundClient } = await load();
    await createOzowRefundClient({ environment }).create(send);
    const headers = (sent(fetcher)[0]![1] as RequestInit).headers as Record<string, string>;
    expect(logged.warn).toHaveBeenCalledWith("Ozow refused a refund call", {
      operation: "create",
      status: 403,
      ozowErrorCode: undefined,
      title: undefined,
      detail: undefined,
      correlationId: headers["Correlation-Id"],
    });
  });

  it("logs Ozow's X-Correlation-ID header when the body has none, and skips a huge body", async () => {
    logged.warn.mockClear();
    fakeFetch(
      new Response("x".repeat(10), {
        status: 403,
        headers: { "X-Correlation-ID": "ozow-header-corr", "Content-Length": "999999" },
      })
    );
    const { createOzowRefundClient } = await load();
    expect(await createOzowRefundClient({ environment }).create(send)).toMatchObject({
      outcome: "refused",
      failureReason: "ozow_auth",
    });
    expect(logged.warn).toHaveBeenCalledWith(
      "Ozow refused a refund call",
      expect.objectContaining({ status: 403, detail: undefined, correlationId: "ozow-header-corr" })
    );
  });

  it("says which scope Ozow left out of the token, and says nothing when all were granted", async () => {
    const run = async (grantedScope: string) => {
      logged.warn.mockClear();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) =>
          String(input).endsWith("/v1/token")
            ? json({ access_token: "synthetic-token", expires_in: 3600, scope: grantedScope })
            : json({ title: "Forbidden" }, 403)
        )
      );
      const { createOzowRefundClient } = await load();
      await createOzowRefundClient({ environment }).create(send);
      return logged.warn.mock.calls.filter(
        ([message]) => message === "Ozow token lacks a requested scope"
      );
    };
    expect(await run("webhooks")).toEqual([
      [
        "Ozow token lacks a requested scope",
        expect.objectContaining({ missing: "refunds", granted: "webhooks" }),
      ],
    ]);
    expect(await run("refunds webhooks")).toEqual([]);
    expect(await run("refunds,webhooks")).toEqual([]);
  });

  it("treats a conflict or an answer it cannot match as unknown, never as refused", async () => {
    fakeFetch(json({}, 409));
    let mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).create(send)).toEqual({
      outcome: "unknown",
      status: 409,
    });
    fakeFetch(json(refundBody({ amount: { currency: "ZAR", value: 70 } }), 201));
    mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).create(send)).toMatchObject({
      outcome: "unknown",
    });
  });

  it("accepts a list of one or the refund itself, and no other number of refunds", async () => {
    fakeFetch(json(refundBody(), 201));
    let mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).create(send)).toMatchObject({
      outcome: "accepted",
    });
    const other = refundBody({ id: "c2fa5055-19c5-41ab-86dd-15272d103455" });
    for (const answer of [[], [refundBody(), other], [refundBody({ transactionId: REFUND })]]) {
      fakeFetch(json(answer));
      mod = await load();
      // Ozow said yes, so a refund may exist: unknown, never refused.
      expect(await mod.createOzowRefundClient({ environment }).create(send)).toEqual({
        outcome: "unknown",
        status: 200,
      });
    }
  });

  it("refuses to run with mock Ozow or without the refund key, before any request", async () => {
    const fetcher = fakeFetch();
    process.env.ENABLE_MOCK_OZOW = "true";
    let mod = await load();
    await expect(mod.createOzowRefundClient({ environment }).create(send)).rejects.toThrow(
      /mock Ozow/
    );
    delete process.env.ENABLE_MOCK_OZOW;
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment: { OZOW_API_REFUNDS_ENABLED: "true" } }).prepare()
    ).rejects.toThrow(/refund key/);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("reading refunds back", () => {
  it("reads one refund and refuses another id", async () => {
    fakeFetch(json(refundBody({ status: 1 })));
    let mod = await load();
    expect(await mod.createOzowRefundClient({ environment }).get(REFUND)).toMatchObject({
      status: "Complete",
    });
    fakeFetch(json(refundBody({ id: "c2fa5055-19c5-41ab-86dd-15272d103455" })));
    mod = await load();
    await expect(mod.createOzowRefundClient({ environment }).get(REFUND)).rejects.toThrow(
      /invalid refund/
    );
    fakeFetch(json({ title: "Not found" }, 404));
    mod = await load();
    await expect(mod.createOzowRefundClient({ environment }).get(REFUND)).rejects.toBeInstanceOf(
      mod.OzowRefundNotFoundError
    );
  });

  it("reads a transaction's refunds from the full list by date, never by transaction", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 23:30 on 13 November in UTC is already 14 November in South Africa.
      vi.setSystemTime(new Date("2026-11-13T23:30:00Z"));
      const other = refundBody({
        id: "c2fa5055-19c5-41ab-86dd-15272d103455",
        transactionId: "d3fa5055-19c5-41ab-86dd-15272d103455",
      });
      const fetcher = fakeFetch(json({ results: [other, refundBody()], meta: { totalItems: 2 } }));
      let mod = await load();
      const facts = await mod
        .createOzowRefundClient({ environment })
        .transactionRefunds(TX, new Date("2026-11-13T00:05:00Z"));
      expect(facts.map((fact) => fact.refundId)).toEqual([REFUND]);
      const url = new URL(String(sent(fetcher)[0][0]));
      expect(url.pathname).toBe("/v1/refunds");
      expect(url.searchParams.get("fromDate")).toBe("2026-11-13T00:00:00.000Z");
      expect(url.searchParams.get("toDate")).toBe("2026-11-14T23:59:59.999Z");
      // No site filter: a filter could hide this transaction's refund.
      expect(url.searchParams.has("siteCode")).toBe(false);
      // No send time: the last 30 days, longer than Ozow's refund window.
      const wide = fakeFetch(json({ results: [], meta: { totalItems: 0 } }));
      mod = await load();
      expect(
        await mod.createOzowRefundClient({ environment }).transactionRefunds(TX, null)
      ).toEqual([]);
      expect(new URL(String(sent(wide)[0][0])).searchParams.get("fromDate")).toBe(
        "2026-10-14T00:00:00.000Z"
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("never says 'no such refund' from a list that is refused, cut short or unreadable", async () => {
    const answers: Array<[Response | Error, RegExp]> = [
      [new Error("network"), /list failed/],
      [json({ title: "Forbidden" }, 403), /list failed/],
      [
        json({ results: [], links: { next: "https://stagingone.ozow.com/v1/x?offset=50" } }),
        /not complete/,
      ],
      [json({ results: [refundBody()], meta: { totalItems: 3 } }), /shorter than its total/],
      [
        json({ results: [refundBody({ status: "Refunded" })], meta: { totalItems: 1 } }),
        /list item/,
      ],
      [json({}), /Invalid Ozow refund list/],
    ];
    for (const [answer, message] of answers) {
      fakeFetch(answer);
      const mod = await load();
      await expect(
        mod.createOzowRefundClient({ environment }).transactionRefunds(TX, new Date())
      ).rejects.toThrow(message);
    }
  });

  it("lists by date, page by page by offset, until Ozow's total", async () => {
    const id = (n: number) => `${String(n).padStart(8, "0")}-19c5-41ab-86dd-15272d103455`;
    const items = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => refundBody({ id: id(from + i) }));
    // Ozow's RefundList: results, links (self/next...) and meta.totalItems.
    const page = (results: unknown[], offset: number, totalItems: number | undefined) =>
      json({
        results,
        links: { self: `https://stagingone.ozow.com/v1/refunds?offset=${offset}` },
        meta:
          totalItems === undefined ? {} : { totalItems, totalPages: Math.ceil(totalItems / 50) },
      });
    const fetcher = fakeFetch(
      page(items(0, 50), 0, 52),
      page([...items(50, 1), refundBody({ id: id(51), status: "Refunded" })], 50, 52)
    );
    let mod = await load();
    const { facts, unreadable } = await mod
      .createOzowRefundClient({ environment })
      .list(new Date("2026-11-10T00:00:00Z"), new Date("2026-11-13T00:00:00Z"));
    expect(facts).toHaveLength(51);
    expect(unreadable).toBe(1);
    const urls = sent(fetcher).map(([input]) => new URL(String(input)));
    expect(urls.map((url) => url.searchParams.get("offset"))).toEqual(["0", "50"]);
    expect(urls[0].searchParams.get("limit")).toBe("50");
    expect(urls[0].searchParams.get("fromDate")).toBe("2026-11-10T00:00:00.000Z");
    expect(urls[0].searchParams.get("siteCode")).toBe("SYN-001");
    expect(urls.every((url) => url.origin === "https://stagingone.ozow.com")).toBe(true);
    // A short page without a total is the whole list.
    fakeFetch(page(items(0, 2), 0, undefined));
    mod = await load();
    expect(
      (await mod.createOzowRefundClient({ environment }).list(new Date(), new Date())).facts
    ).toHaveLength(2);
    // A full page without a total may hide more refunds: the run fails.
    fakeFetch(page(items(0, 50), 0, undefined));
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment }).list(new Date(), new Date())
    ).rejects.toThrow(/no total/);
    // Fewer refunds than Ozow's total, or a total that changes: the run fails.
    fakeFetch(page(items(0, 3), 0, 5));
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment }).list(new Date(), new Date())
    ).rejects.toThrow(/shorter than its total/);
    fakeFetch(page(items(0, 50), 0, 60), page(items(50, 10), 50, 61));
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment }).list(new Date(), new Date())
    ).rejects.toThrow(/changed/);
    // A page repeated (Ozow ignored the offset): not the whole list.
    fakeFetch(page(items(0, 50), 0, 60), page(items(0, 10), 50, 60));
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment }).list(new Date(), new Date())
    ).rejects.toThrow(/repeated/);
    fakeFetch(json({ results: [], meta: { totalItems: "2" } }));
    mod = await load();
    await expect(
      mod.createOzowRefundClient({ environment }).list(new Date(), new Date())
    ).rejects.toThrow(/Invalid Ozow refund list/);
  });
});
