/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationServiceApi } from "./service-api";
import type { OzowRefundClient } from "../payments/ozow-refunds";

vi.mock("server-only", () => ({}));
const logged = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));
vi.mock("../utils/logger", () => ({ createLogger: () => logged }));
vi.mock("@/lib/config/env", () => ({ env: vi.fn(() => "") }));

const {
  approveStaffRefund,
  readStaffOzowRefunds,
  requestStaffOzowRefund,
  runOzowRefundJobs,
  runOzowRefundReconciliation,
  sendOzowRefund,
} = await import("./ozow-refunds");
const { OzowRefundNotFoundError, OzowRefundUnavailableError } =
  await import("../payments/ozow-refunds");

const REQUEST = "11111111-2222-4333-8444-555555555555";
const TX = "497f6eca-6276-4993-bfeb-53cbbbba6f08";
const REFUND = "b1fa5055-19c5-41ab-86dd-15272d103455";
const claimed = {
  request_id: REQUEST,
  claimed: true,
  status: "sent",
  attempt: 1,
  sent_at: "2026-11-13T09:29:00.000Z",
  idempotency_key: `vm-refund-${REQUEST}`,
  transaction_id: TX,
  amount_cents: 6900,
  reason_code: "s14_cancellation",
};
const recorded = (status = "sent") => ({
  request_id: REQUEST,
  outcome: "pending",
  status,
  ozow_refund_id: REFUND,
  ozow_status: "Pending",
});

const rpc = vi.fn();
const service = { rpc } as unknown as FoundationServiceApi;
const client = {
  prepare: vi.fn(async () => {}),
  create: vi.fn(),
  get: vi.fn(),
  transactionRefunds: vi.fn(),
  list: vi.fn(),
} satisfies OzowRefundClient;
const answer = (answers: Record<string, unknown>) =>
  rpc.mockImplementation(async (name: string) => ({ data: answers[name], error: null }));
const calls = (name: string) => rpc.mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  vi.clearAllMocks();
  client.prepare.mockResolvedValue(undefined);
});

describe("sending an approved refund", () => {
  it("claims it, sends Ozow the record's own key and stores Ozow's answer", async () => {
    answer({ claim_ozow_refund_send: claimed, record_ozow_refund_send: recorded() });
    client.create.mockResolvedValue({
      outcome: "accepted",
      fact: {
        refundId: REFUND,
        transactionId: TX,
        amountCents: 6900,
        status: "Pending",
        requestedAt: "2026-11-13T09:30:00.000Z",
        completedAt: null,
      },
    });
    await expect(sendOzowRefund(service, client, REQUEST)).resolves.toEqual({
      sent: true,
      status: "sent",
      answered: true,
    });
    expect(client.create).toHaveBeenCalledExactlyOnceWith({
      transactionId: TX,
      amountCents: 6900,
      reason: "VerifyMzansi refund: s14 cancellation",
      idempotencyKey: `vm-refund-${REQUEST}`,
    });
    expect(calls("record_ozow_refund_send")[0][1]).toEqual({
      p_request_id: REQUEST,
      p_result: {
        outcome: "accepted",
        refund_id: REFUND,
        transaction_id: TX,
        amount_cents: 6900,
        status: "Pending",
        requested_at: "2026-11-13T09:30:00.000Z",
        completed_at: null,
      },
    });
  });

  it("never calls Ozow when the database does not hand the record over", async () => {
    answer({ claim_ozow_refund_send: { request_id: REQUEST, claimed: false, status: "sent" } });
    await expect(sendOzowRefund(service, client, REQUEST)).resolves.toEqual({
      sent: false,
      status: "sent",
      reason: "not_claimed",
    });
    expect(client.create).not.toHaveBeenCalled();
    expect(calls("record_ozow_refund_send")).toHaveLength(0);
  });

  it("claims nothing when no refunds token can be had", async () => {
    client.prepare.mockRejectedValue(new OzowRefundUnavailableError("no key"));
    await expect(sendOzowRefund(service, client, REQUEST)).resolves.toMatchObject({
      sent: false,
      reason: "unavailable",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("stores an unreachable Ozow as unknown, and a refusal as refused", async () => {
    answer({ claim_ozow_refund_send: claimed, record_ozow_refund_send: recorded() });
    client.create.mockRejectedValueOnce(new OzowRefundUnavailableError("down"));
    await sendOzowRefund(service, client, REQUEST);
    client.create.mockResolvedValueOnce({
      outcome: "refused",
      failureReason: "ozow_refused",
      status: 400,
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(calls("record_ozow_refund_send").map(([, args]) => args.p_result)).toEqual([
      { outcome: "unknown" },
      { outcome: "refused", failure_reason: "ozow_refused", http_status: 400 },
    ]);
  });

  it("sends Ozow's HTTP status with a refusal, which today's database safely ignores", () => {
    // The current command reads only the fields it knows from the result and
    // never checks its key set, so the extra field is safe before the column
    // for it exists (expand first; the update that stores it reads it).
    const sql = readFileSync(
      "database/foundation/current/functions/internal/record_ozow_refund_send.sql",
      "utf8"
    );
    expect(sql).toContain("p_result->>'failure_reason'");
    expect(sql).not.toMatch(/jsonb_object_keys|\?&|\?\|/);
  });

  it("never sends again while Ozow may have the refund, even if Ozow ignored the key", async () => {
    // A fake Ozow that ignores Idempotency-Key: every POST makes a new refund.
    // The first answer is lost on the way back.
    const made: ReturnType<typeof fact>[] = [];
    client.create.mockImplementation(async () => {
      made.push(
        fact({ refundId: `${made.length}0fa5055-19c5-41ab-86dd-15272d103455`, status: "Pending" })
      );
      throw new OzowRefundUnavailableError("answer lost");
    });
    client.transactionRefunds.mockImplementation(async () => [...made]);
    answer({ claim_ozow_refund_send: claimed, record_ozow_refund_send: recorded() });
    await sendOzowRefund(service, client, REQUEST);
    expect(made).toHaveLength(1);
    expect(client.transactionRefunds).not.toHaveBeenCalled();
    // The retry reads the transaction's refunds first, hands the one that
    // could be this send to the database, and sends nothing.
    answer({
      claim_ozow_refund_send: { ...claimed, attempt: 2 },
      apply_ozow_refund_status: { outcome: "pending", request_id: REQUEST },
      record_ozow_refund_send: recorded(),
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(made).toHaveLength(1);
    expect(client.create).toHaveBeenCalledOnce();
    // Read from ten minutes before the first send.
    expect(client.transactionRefunds).toHaveBeenCalledWith(
      claimed.transaction_id,
      new Date(Date.parse(claimed.sent_at) - 10 * 60 * 1000)
    );
    expect(calls("apply_ozow_refund_status")[0][1].p_event).toMatchObject({
      refund_id: made[0].refundId,
      source: "refund_check",
    });
    expect(calls("record_ozow_refund_send").map(([, args]) => args.p_result)).toEqual([
      { outcome: "unknown" },
      { outcome: "unknown" },
    ]);
    // A list Ozow cannot give in full: still nothing is sent.
    client.transactionRefunds.mockRejectedValueOnce(new OzowRefundUnavailableError("not complete"));
    answer({
      claim_ozow_refund_send: { ...claimed, attempt: 3 },
      record_ozow_refund_send: recorded(),
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(made).toHaveLength(1);
    expect(client.create).toHaveBeenCalledOnce();
  });

  it("a refund of the transaction recorded for another refund is not this send", async () => {
    client.create.mockRejectedValue(new OzowRefundUnavailableError("down"));
    client.transactionRefunds.mockResolvedValue([fact({ requestedAt: null })]);
    answer({
      claim_ozow_refund_send: { ...claimed, attempt: 2 },
      apply_ozow_refund_status: {
        outcome: "unchanged",
        request_id: "99999999-2222-4333-8444-555555555555",
      },
      record_ozow_refund_send: recorded(),
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(client.create).toHaveBeenCalledOnce();
    // An Ozow refund that belongs to no record may be this send: nothing is sent.
    client.create.mockClear();
    answer({
      claim_ozow_refund_send: { ...claimed, attempt: 2 },
      apply_ozow_refund_status: { outcome: "unmatched" },
      record_ozow_refund_send: recorded(),
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(client.create).not.toHaveBeenCalled();
  });

  it("sends again only when Ozow's complete list has no refund that could be it", async () => {
    client.create.mockRejectedValue(new OzowRefundUnavailableError("down"));
    // An older refund of the transaction (before this send) is not this one.
    client.transactionRefunds.mockResolvedValue([
      fact({ requestedAt: "2026-11-01T09:00:00.000Z" }),
    ]);
    answer({
      claim_ozow_refund_send: { ...claimed, attempt: 2 },
      record_ozow_refund_send: recorded(),
    });
    await sendOzowRefund(service, client, REQUEST);
    expect(client.create).toHaveBeenCalledOnce();
    expect(calls("apply_ozow_refund_status")).toHaveLength(0);
  });

  it("refuses a claim the database did not shape as expected", async () => {
    answer({ claim_ozow_refund_send: { ...claimed, idempotency_key: "other-key" } });
    await expect(sendOzowRefund(service, client, REQUEST)).rejects.toThrow();
    expect(client.create).not.toHaveBeenCalled();
  });
});

const fact = (overrides: Record<string, unknown> = {}) => ({
  refundId: REFUND,
  transactionId: TX,
  amountCents: 6900,
  status: "Complete",
  requestedAt: "2026-11-13T09:30:00.000Z",
  completedAt: null,
  ...overrides,
});

describe("the 10-minute job", () => {
  it("sends due refunds, then reads unsettled ones back from Ozow", async () => {
    answer({
      list_ozow_refund_sends_due: [REQUEST],
      claim_ozow_refund_send: { request_id: REQUEST, claimed: false, status: "applied" },
      claim_ozow_refund_checks: [
        {
          request_id: REQUEST,
          ozow_refund_id: REFUND,
          transaction_id: TX,
          amount_cents: 6900,
          sent_at: null,
        },
      ],
      apply_ozow_refund_status: { outcome: "applied" },
    });
    client.get.mockResolvedValue(fact());
    await expect(runOzowRefundJobs(service, client)).resolves.toEqual({
      attempted: 0,
      checked: 1,
      failures: 0,
    });
    expect(calls("list_ozow_refund_sends_due")[0][1]).toEqual({ p_limit: 2 });
    expect(calls("apply_ozow_refund_status")[0][1]).toMatchObject({
      p_event: { refund_id: REFUND, status: "Complete", source: "refund_check" },
    });
    expect(client.create).not.toHaveBeenCalled();
  });

  it("logs a failed step with this module's reason and Ozow's status, and nothing more for other errors", async () => {
    const check = {
      request_id: REQUEST,
      ozow_refund_id: REFUND,
      transaction_id: TX,
      amount_cents: 6900,
      sent_at: null,
    };
    const run = async (error: Error) => {
      logged.error.mockClear();
      answer({ list_ozow_refund_sends_due: [], claim_ozow_refund_checks: [check] });
      client.get.mockRejectedValue(error);
      await expect(runOzowRefundJobs(service, client)).resolves.toMatchObject({ failures: 1 });
      return logged.error.mock.calls.find(([message]) => message === "Ozow refund job step failed");
    };
    expect(await run(new OzowRefundUnavailableError("Ozow refund lookup failed", 403))).toEqual([
      "Ozow refund job step failed",
      {
        step: "check",
        requestId: REQUEST,
        error: "OzowRefundUnavailableError",
        reason: "Ozow refund lookup failed",
        status: 403,
      },
    ]);
    expect(await run(new Error("anything"))).toEqual([
      "Ozow refund job step failed",
      { step: "check", requestId: REQUEST, error: "Error" },
    ]);
  });

  it("reports a refund Ozow does not have, and a lost send with nothing that fits", async () => {
    answer({
      list_ozow_refund_sends_due: [],
      claim_ozow_refund_checks: [
        {
          request_id: REQUEST,
          ozow_refund_id: REFUND,
          transaction_id: TX,
          amount_cents: 6900,
          sent_at: null,
        },
        {
          request_id: "22222222-2222-4333-8444-555555555555",
          ozow_refund_id: null,
          transaction_id: TX,
          amount_cents: 6900,
          sent_at: "2026-11-13T10:00:00.000Z",
        },
      ],
      report_ozow_refund_missing: { request_id: REQUEST, status: "sent", reported: true },
    });
    client.get.mockRejectedValue(new OzowRefundNotFoundError());
    // An earlier refund of the same amount (before the send) never fits.
    client.transactionRefunds.mockResolvedValue([
      fact({ requestedAt: "2026-11-12T08:00:00.000Z" }),
    ]);
    const result = await runOzowRefundJobs(service, client);
    expect(result.checked).toBe(2);
    expect(calls("report_ozow_refund_missing")).toHaveLength(2);
    expect(calls("apply_ozow_refund_status")).toHaveLength(0);
  });

  it("never reports a lost send missing while Ozow has a refund that could be it", async () => {
    answer({
      list_ozow_refund_sends_due: [],
      claim_ozow_refund_checks: [
        {
          request_id: REQUEST,
          ozow_refund_id: null,
          transaction_id: TX,
          amount_cents: 6900,
          sent_at: "2026-11-13T10:00:00.000Z",
        },
      ],
      apply_ozow_refund_status: { outcome: "unmatched" },
    });
    // No request time and another amount: it is still handed to the database.
    client.transactionRefunds.mockResolvedValue([fact({ requestedAt: null, amountCents: 6800 })]);
    await runOzowRefundJobs(service, client);
    expect(calls("report_ozow_refund_missing")).toHaveLength(0);
    expect(calls("apply_ozow_refund_status")).toHaveLength(1);
  });
  it("only reads refunds back, never sends, while switched off", async () => {
    answer({ claim_ozow_refund_checks: [] });
    await runOzowRefundJobs(service, client, undefined, false);
    expect(calls("list_ozow_refund_sends_due")).toHaveLength(0);
    expect(calls("claim_ozow_refund_checks")).toHaveLength(1);
    expect(client.create).not.toHaveBeenCalled();
  });
  it("stops starting Ozow requests when its time is up", async () => {
    let now = 0;
    answer({ list_ozow_refund_sends_due: [REQUEST, REQUEST] });
    client.prepare.mockImplementation(async () => {
      now += 25_000;
      throw new OzowRefundUnavailableError("down");
    });
    const result = await runOzowRefundJobs(service, client, () => now);
    expect(client.prepare).toHaveBeenCalledOnce();
    expect(result).toEqual({ attempted: 0, checked: 0, failures: 1 });
    expect(calls("claim_ozow_refund_checks")).toHaveLength(0);
  });
});

describe("the daily check", () => {
  it("reads three days of Ozow refunds and changes nothing itself", async () => {
    answer({ reconcile_ozow_refunds: { checked: 1, unmatched: 1, mismatched: 0, stuck: 0 } });
    client.list.mockResolvedValue({ facts: [fact({ requestedAt: null })], unreadable: 0 });
    const now = new Date("2026-11-13T05:15:00Z");
    await expect(runOzowRefundReconciliation(service, client, now)).resolves.toMatchObject({
      unmatched: 1,
      listed: true,
    });
    expect(client.list).toHaveBeenCalledWith(new Date("2026-11-10T05:15:00Z"), now);
    expect(client.create).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["reconcile_ozow_refunds"]);
  });

  it("still checks for stuck refunds when Ozow's list cannot be read", async () => {
    answer({ reconcile_ozow_refunds: { checked: 0, unmatched: 0, mismatched: 0, stuck: 2 } });
    client.list.mockRejectedValue(new OzowRefundUnavailableError("down"));
    await expect(runOzowRefundReconciliation(service, client)).resolves.toMatchObject({
      stuck: 2,
      listed: false,
    });
    expect(calls("reconcile_ozow_refunds")[0][1]).toEqual({ p_refunds: [] });
  });
});

describe("refund follow-ups, read before the database update", () => {
  const staffRpc = vi.fn();
  const staffApi = { rpc: staffRpc } as unknown as FoundationAuthenticatedApi;
  const PAYMENT = "33333333-2222-4333-8444-555555555555";
  const record = (overrides: Record<string, unknown> = {}) => ({
    id: REQUEST,
    payment_id: PAYMENT,
    line_id: null,
    channel: "api",
    status: "failed",
    amount_cents: 6900,
    reason_code: "s14_cancellation",
    needs_approval: false,
    requested_at: "2026-11-13T09:00:00.000Z",
    approved_at: null,
    sent_at: null,
    applied_at: null,
    failed_at: "2026-11-13T09:10:00.000Z",
    returned_at: null,
    failure_reason: "payment_changed",
    ozow_refund_id: null,
    ozow_status: null,
    ozow_status_at: null,
    send_outcome: null,
    send_attempts: 0,
    ozow_missing_at: null,
    requested_by_me: false,
    ...overrides,
  });
  const list = (records: unknown[]) => ({
    data: {
      typed_reference_retired: false,
      payments: [{ payment_id: PAYMENT, ozow_refundable: true }],
      records,
      attention: [],
    },
    error: null,
  });

  it("reads records with the old and new reason codes and failure reasons", async () => {
    staffRpc.mockResolvedValueOnce(
      list([
        record(),
        record({ reason_code: "renewal_cancelled_before_start", failure_reason: null }),
        record({ failure_reason: "outside_refund_window" }),
      ])
    );
    const read = await readStaffOzowRefunds(staffApi, [PAYMENT]);
    expect(read.records.map((r) => [r.reason_code, r.failure_reason])).toEqual([
      ["s14_cancellation", "payment_changed"],
      ["renewal_cancelled_before_start", null],
      ["s14_cancellation", "outside_refund_window"],
    ]);
  });

  it("still refuses a reason code or failure reason it does not know", async () => {
    for (const overrides of [{ reason_code: "goodwill" }, { failure_reason: "ozow_late" }]) {
      staffRpc.mockResolvedValueOnce(list([record(overrides)]));
      await expect(readStaffOzowRefunds(staffApi, [PAYMENT])).rejects.toMatchObject({
        status: 503,
      });
    }
  });

  it("claims a send with the new reason code", async () => {
    answer({
      claim_ozow_refund_send: { ...claimed, reason_code: "renewal_cancelled_before_start" },
      record_ozow_refund_send: recorded(),
    });
    client.create.mockRejectedValue(new OzowRefundUnavailableError("down"));
    await sendOzowRefund(service, client, REQUEST);
    expect(client.create.mock.calls[0][0].reason).toBe(
      "VerifyMzansi refund: renewal cancelled before start"
    );
  });

  it("words the new refusals for staff", async () => {
    const cases: [string, string][] = [
      [
        "renewal_queued",
        "This slot has a renewal waiting. Refund the renewal first, then this period.",
      ],
      [
        "renewal_already_started",
        "'Cancelled before the renewal started' is only for a renewal whose days have not started. Choose another reason.",
      ],
      [
        "outside_refund_window",
        "Ozow refunds are possible only up to 13 days after the payment. Pay it back by bank transfer and record the bank reference instead.",
      ],
    ];
    for (const [details, message] of cases) {
      const error = { data: null, error: { code: "PT409", details, message: "refused" } };
      staffRpc.mockResolvedValueOnce(error);
      await expect(
        requestStaffOzowRefund(staffApi, {
          paymentId: PAYMENT,
          lineId: null,
          reasonCode: "s14_cancellation",
          reason: "Cancelled within the cooling-off period",
        })
      ).rejects.toMatchObject({ status: 409, message });
      staffRpc.mockResolvedValueOnce(error);
      await expect(approveStaffRefund(staffApi, REQUEST)).rejects.toMatchObject({
        status: 409,
        message,
      });
    }
  });
});
