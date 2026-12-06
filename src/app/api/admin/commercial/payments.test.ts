/** @vitest-environment node */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { POST } from "./route";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { checkRateLimit } from "@/lib/utils/rate-limit";
vi.mock("@/lib/foundation/request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture" }),
}));
vi.mock("@/lib/services/email", () => ({ sendOrganisationAdminInviteEmail: vi.fn() }));

const payment = "11111111-1111-4111-8111-111111111111",
  line = "22222222-2222-4222-8222-222222222222",
  csrf = "c".repeat(64),
  rpc = vi.fn();
function request(body: unknown) {
  return new NextRequest("https://verifymzansi.com/api/admin/commercial", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      origin: "https://verifymzansi.com",
      "content-type": "application/json",
      cookie: `vm_csrf=${csrf}`,
      "x-csrf-token": csrf,
    },
  });
}
const refundReply = {
  request_id: line,
  status: "applied",
  kind: "refunded",
  released_activations: 1,
  payment_status: "refunded",
  repeated: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false });
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticate: async () => ({ rpc }),
    authenticateCaller: async () => ({
      api: { rpc },
      accountId: "00000000-0000-4000-8000-0000000000aa",
      sessionId: "00000000-0000-4000-8000-0000000000ab",
    }),
    respond: (response: NextResponse) => response,
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
});
afterEach(() => vi.unstubAllEnvs());

it("refuses a refund without a reference before any database call", async () => {
  const response = await POST(
    request({
      action: "payment.reverse",
      paymentId: payment,
      kind: "refunded",
      reasonCode: "billing_error",
      reason: "Charged twice by mistake",
    })
  );
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ error: "Enter the refund reference." });
  expect(rpc).not.toHaveBeenCalled();
});

it("refuses a refund without a reason code", async () => {
  const response = await POST(
    request({
      action: "payment.reverse",
      paymentId: payment,
      kind: "refunded",
      ozowReference: "OZ-REF-1",
      reason: "Charged twice by mistake",
    })
  );
  expect(response.status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
});

it("records a whole-payment refund and a slot refund with the new commands", async () => {
  rpc.mockResolvedValue({ data: refundReply, error: null });
  const whole = await POST(
    request({
      action: "payment.reverse",
      paymentId: payment.toUpperCase(),
      kind: "refunded",
      reasonCode: "duplicate",
      ozowReference: "OZ-REF-1",
      reason: "Charged twice by mistake",
    })
  );
  expect(whole.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_payment_refund",
    {
      p_payment_id: payment,
      p_kind: "refunded",
      p_reason_code: "duplicate",
      p_reason: "Charged twice by mistake",
      p_ozow_reference: "OZ-REF-1",
    },
    { get: false }
  );
  rpc.mockResolvedValue({ data: { ...refundReply, line_id: line }, error: null });
  const slot = await POST(
    request({
      action: "payment.reverse_slot",
      lineId: line,
      kind: "chargeback",
      reasonCode: "s14_cancellation",
      ozowReference: "OZ-CB-1",
      reason: "Bank chargeback on one slot",
    })
  );
  expect(slot.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_slot_refund",
    expect.objectContaining({ p_line_id: line, p_kind: "chargeback", p_ozow_reference: "OZ-CB-1" }),
    { get: false }
  );
});

it("activates a paid but undelivered payment and approves a waiting refund", async () => {
  rpc.mockResolvedValueOnce({
    data: {
      payment_id: payment,
      fulfillment_status: "fulfilled",
      entitlements: 1,
      addon_window: false,
      commissions: 0,
      repeated: false,
    },
    error: null,
  });
  const activated = await POST(
    request({ action: "payment.activate", paymentId: payment, reason: "Paid after cancel" })
  );
  expect(activated.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "activate_staff_paid_payment",
    { p_payment_id: payment, p_reason: "Paid after cancel" },
    { get: false }
  );
  rpc.mockResolvedValueOnce({ data: context("manual"), error: null });
  rpc.mockResolvedValueOnce({
    data: null,
    error: { code: "42501", details: "refund_approver_same", message: "refused" },
  });
  const approved = await POST(request({ action: "payment.refund_approve", requestId: line }));
  expect(approved.status).toBe(403);
  expect(await approved.json()).toMatchObject({
    error: "Another staff member must approve this refund: you recorded it.",
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "approve_staff_payment_refund",
    { p_request_id: line },
    { get: false }
  );
});

const context = (channel: string) => ({
  channel,
  status: "awaiting_approval",
  ozow_checked: false,
  ozow_missing: false,
});

it("never approves a refund through Ozow here while refunds through Ozow are off", async () => {
  vi.stubEnv("OZOW_API_REFUNDS_ENABLED", "false");
  rpc.mockResolvedValueOnce({ data: context("api"), error: null });
  const response = await POST(request({ action: "payment.refund_approve", requestId: line }));
  expect(response.status).toBe(409);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    "get_staff_refund_context",
    { p_payment_id: null, p_line_id: null, p_request_id: line },
    { get: false }
  );
});

const transfer = {
  action: "payment.record_transfer",
  accountEmail: "thandi@example.test",
  termDays: 30,
  slots: 2,
  amountCents: 13800,
  bankReference: "FNB 2026-11 A1",
  clearedOn: "2026-11-13",
  coolingOffWaiver: true,
  reason: "EFT cleared; written waiver on file",
};

const waitingRecord = {
  transfer_id: line,
  status: "awaiting_confirmation",
  account_id: payment,
  customer_email: "thandi@example.test",
  similar_records: 0,
  customer_name: "Thandi D.",
  term_days: 30,
  slots: 2,
  amount_received_cents: 13800,
  bank_reference: "FNB 2026-11 A1",
  cleared_on: "2026-11-13",
  reason: "EFT cleared; written waiver on file",
  recorded_at: "2026-11-13T10:00:00.000+00:00",
  recorded_by_me: true,
  recorded_by_name: null,
  payment_id: null,
};

it("confirms a waiting transfer, and refuses the recorder in plain words", async () => {
  rpc.mockResolvedValueOnce({
    data: {
      ...waitingRecord,
      status: "confirmed",
      recorded_by_me: false,
      payment_id: payment,
      commissions: 0,
      slots_started: 2,
      ends_at: "2026-12-13T10:00:00.000+00:00",
      repeated: false,
    },
    error: null,
  });
  const confirmed = await POST(request({ action: "payment.transfer_confirm", transferId: line }));
  expect(confirmed.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "confirm_staff_invoice_payment",
    { p_transfer_id: line },
    { get: false }
  );
  rpc.mockResolvedValueOnce({
    data: null,
    error: { code: "42501", details: "transfer_confirmer_same", message: "refused" },
  });
  const own = await POST(request({ action: "payment.transfer_confirm", transferId: line }));
  expect(own.status).toBe(403);
  expect(await own.json()).toMatchObject({
    error: "Another staff member must confirm this bank transfer: you recorded it.",
  });
  rpc.mockResolvedValueOnce({
    data: { ...waitingRecord, status: "declined", repeated: false },
    error: null,
  });
  const declined = await POST(
    request({
      action: "payment.transfer_decline",
      transferId: line,
      reason: "The bank shows no such transfer",
    })
  );
  expect(declined.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "decline_staff_invoice_payment",
    { p_transfer_id: line, p_reason: "The bank shows no such transfer" },
    { get: false }
  );
});

it("records a cleared bank transfer with the staff command", async () => {
  rpc.mockResolvedValueOnce({ data: { ...waitingRecord, repeated: false }, error: null });
  const response = await POST(request(transfer));
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_invoice_payment",
    {
      p_account_email: "thandi@example.test",
      p_term_days: 30,
      p_slots: 2,
      p_amount_cents: 13800,
      p_bank_reference: "FNB 2026-11 A1",
      p_cleared_on: "2026-11-13",
      p_cooling_off_waiver: true,
      p_reason: "EFT cleared; written waiver on file",
    },
    { get: false }
  );
});

it("refuses a bank transfer without the written waiver or with a bad term before any call", async () => {
  const unticked = await POST(request({ ...transfer, coolingOffWaiver: false }));
  expect(unticked.status).toBe(422);
  expect(await unticked.json()).toMatchObject({
    error: "Confirm the customer agreed in writing to the cooling-off waiver.",
  });
  const term = await POST(request({ ...transfer, termDays: 60 }));
  expect(term.status).toBe(422);
  const date = await POST(request({ ...transfer, clearedOn: "13/11/2026" }));
  expect(date.status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
});

// Customer invoices (P2b): the database numbers, prices and audits them.
const invoiceRequest = {
  action: "invoice.issue",
  accountEmail: " thandi@example.test ",
  termDays: 90,
  slots: 3,
  dueDays: 7,
  requestId: payment,
  reason: "Invoice requested by email",
};
it("issues and voids a customer invoice with the staff commands", async () => {
  const view = {
    invoice_id: line,
    invoice_number: "VM-2026-000001",
    status: "issued",
    issued_at: "2026-11-14T08:00:00.000+00:00",
    due_on: "2026-11-21",
    seller: {
      legal_name: "Verifymzansi (Pty) Ltd",
      registration_number: "2026/155305/07",
      vat_registered: false,
    },
    buyer: null,
    revision: 1,
    term_days: 90,
    slots: 3,
    unit_price_cents: 20700,
    total_cents: 62100,
    description: "3 × Individual slot — 90 days",
    currency: "ZAR",
    payment_reference: "VM-2026-000001",
    cooling_off_consent_at: null,
    cooling_off_consent_version: null,
    consent: {
      version: "invoice-cooling-off-v1",
      wording: "My slots start as soon as this invoice is paid.",
    },
    paid_at: null,
    payment_id: null,
    payment_status: null,
    voided_at: null,
    transfer_waiting: false,
    latest_attempt: null,
    account_id: payment,
    customer_email: "thandi@example.test",
    customer_name: "Thandi D.",
    issued_by_me: true,
    issued_by_name: null,
    issue_reason: "Invoice requested by email",
    void_reason: null,
    attempts: 0,
    extra_payments: [],
  };
  rpc.mockResolvedValue({ data: { ...view, repeated: false }, error: null });
  const issued = await POST(request(invoiceRequest));
  expect(issued.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "issue_staff_invoice",
    {
      p_account_email: "thandi@example.test",
      p_term_days: 90,
      p_slots: 3,
      p_due_days: 7,
      p_reason: "Invoice requested by email",
      p_request_id: payment,
    },
    { get: false }
  );
  rpc.mockResolvedValue({
    data: {
      ...view,
      status: "void",
      voided_at: view.issued_at,
      void_reason: "Wrong term",
      repeated: false,
    },
    error: null,
  });
  const voided = await POST(
    request({ action: "invoice.void", invoiceId: line.toUpperCase(), reason: "Wrong term" })
  );
  expect(voided.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "void_staff_invoice",
    { p_invoice_id: line, p_reason: "Wrong term" },
    { get: false }
  );
});

it("records a bank transfer to an invoice with the staff command", async () => {
  rpc.mockResolvedValue({
    data: {
      transfer_id: line,
      status: "awaiting_confirmation",
      invoice_number: "VM-2026-000001",
      repeated: false,
    },
    error: null,
  });
  const response = await POST(
    request({
      action: "invoice.record_transfer",
      invoiceNumber: "VM-2026-000001",
      bankReference: "FNB 2026-11",
      clearedOn: "2026-11-14",
      coolingOffWaiver: true,
      reason: "EFT cleared on the statement",
    })
  );
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_invoice_transfer",
    expect.objectContaining({
      p_invoice_number: "VM-2026-000001",
      p_bank_reference: "FNB 2026-11",
    }),
    { get: false }
  );
});

it("refuses an invoice with a bad term, slot count or days to pay before any call", async () => {
  for (const change of [
    { termDays: 60 },
    { slots: 26 },
    { dueDays: 0 },
    { dueDays: 31 },
    { requestId: "x" },
  ])
    expect((await POST(request({ ...invoiceRequest, ...change }))).status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
});

it("previews and adds lost days through the two staff commands", async () => {
  const slot = "33333333-3333-4333-8333-333333333333";
  const requestId = "44444444-4444-4444-8444-444444444444";
  rpc.mockResolvedValueOnce({
    data: {
      items: [
        {
          kind: "individual",
          id: slot,
          slots: 1,
          renewals: 0,
          ends_at: "2026-12-22T08:00:00+00:00",
        },
      ],
    },
    error: null,
  });
  const preview = await POST(
    request({ action: "slots.lost_days_preview", accountEmail: " thandi@example.test " })
  );
  expect(preview.status).toBe(200);
  expect((await preview.json()).data.items).toHaveLength(1);
  expect(rpc).toHaveBeenLastCalledWith(
    "get_lost_days_preview",
    { p_email: "thandi@example.test" },
    { get: false }
  );
  rpc.mockResolvedValueOnce({
    data: {
      request_id: requestId,
      days: 5,
      repeated: false,
      items: [
        {
          kind: "individual",
          id: slot,
          slots: 1,
          renewals: 0,
          ends_before: "2026-12-22T08:00:00+00:00",
          ends_after: "2026-12-27T08:00:00+00:00",
        },
      ],
    },
    error: null,
  });
  const added = await POST(
    request({
      action: "slots.add_lost_days",
      accountEmail: "thandi@example.test",
      days: 5,
      reason: "Site down 3 to 5 December",
      requestId: requestId.toUpperCase(),
      expectedIds: [slot],
    })
  );
  expect(added.status).toBe(200);
  expect((await added.json()).data).toMatchObject({ days: 5, repeated: false });
  expect(rpc).toHaveBeenLastCalledWith(
    "add_lost_days",
    {
      p_email: "thandi@example.test",
      p_days: 5,
      p_reason: "Site down 3 to 5 December",
      p_request_id: requestId,
      p_expected_ids: [slot],
    },
    { get: false }
  );
});

it("refuses lost days without the previewed ids, or with ids that are not ids", async () => {
  for (const expectedIds of [undefined, [], ["slot-1"], "33333333-3333-4333-8333-333333333333"]) {
    const response = await POST(
      request({
        action: "slots.add_lost_days",
        accountEmail: "thandi@example.test",
        days: 2,
        reason: "Site down",
        requestId: "44444444-4444-4444-8444-444444444444",
        expectedIds,
      })
    );
    expect(response.status).toBe(422);
  }
  expect(rpc).not.toHaveBeenCalled();
});

it("refuses lost days outside 1 to 30 before any database call, and words a refusal", async () => {
  const response = await POST(
    request({
      action: "slots.add_lost_days",
      accountEmail: "thandi@example.test",
      days: 31,
      reason: "Site down 3 to 5 December",
      requestId: "44444444-4444-4444-8444-444444444444",
      expectedIds: ["33333333-3333-4333-8333-333333333333"],
    })
  );
  expect(response.status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({
    data: null,
    error: { code: "PT409", details: "lost_days_nothing_running", message: "lost days" },
  });
  const nothing = await POST(
    request({
      action: "slots.add_lost_days",
      accountEmail: "thandi@example.test",
      days: 2,
      reason: "Site down",
      requestId: "44444444-4444-4444-8444-444444444444",
      expectedIds: ["33333333-3333-4333-8333-333333333333"],
    })
  );
  expect(nothing.status).toBe(409);
  expect((await nothing.json()).error).toMatch(/refund instead/);
});

const partReply = {
  request_id: line,
  status: "applied",
  channel: "manual",
  kind: "refunded",
  line_id: line,
  amount_cents: 12_000,
  needs_approval: false,
  ends_paid_days: false,
  released_activations: 0,
  payment_status: "complete",
  repeated: false,
};

it("records a part refund of one slot and a first purchase with the refund command", async () => {
  rpc.mockResolvedValue({ data: partReply, error: null });
  const part = await POST(
    request({
      action: "payment.refund",
      requestId: "55555555-5555-4555-8555-555555555555",
      paymentId: payment.toUpperCase(),
      lineId: line,
      amountCents: 12_000,
      reasonCode: "our_failure_after_fix_offered",
      ozowReference: "FNB  PART 0001",
      reason: "Lost days refunded after the fix",
    })
  );
  expect(part.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_refund",
    {
      p_payment_id: payment,
      p_line_id: line,
      p_channel: "reference",
      p_amount_cents: 12_000,
      p_reason_code: "our_failure_after_fix_offered",
      p_reason: "Lost days refunded after the fix",
      p_reference: "FNB PART 0001",
      p_ozow_fact: null,
      p_asked_on: null,
      p_request_id: "55555555-5555-4555-8555-555555555555",
    },
    { get: false }
  );
  rpc.mockResolvedValue({
    data: { ...partReply, line_id: null, amount_cents: 41_400, ends_paid_days: true },
    error: null,
  });
  const first = await POST(
    request({
      action: "payment.refund",
      requestId: "55555555-5555-4555-8555-555555555555",
      paymentId: payment,
      askedOn: "2026-11-20",
      reasonCode: "first_purchase_cancelled",
      ozowReference: "OZ-FIRST-1",
      reason: "First purchase cancelled by email",
    })
  );
  expect(first.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith(
    "record_staff_refund",
    expect.objectContaining({
      p_line_id: null,
      p_amount_cents: null,
      p_reason_code: "first_purchase_cancelled",
      p_asked_on: "2026-11-20",
    }),
    { get: false }
  );
});

it("refuses a part refund with a bad amount or date before any call, and words the database's refusals", async () => {
  for (const extra of [{ amountCents: 0 }, { amountCents: 12.5 }, { askedOn: "20/11/2026" }]) {
    const response = await POST(
      request({
        action: "payment.refund",
        requestId: "55555555-5555-4555-8555-555555555555",
        paymentId: payment,
        reasonCode: "s14_cancellation",
        ozowReference: "OZ-PART-1",
        reason: "Cancelled with notice",
        ...extra,
      })
    );
    expect(response.status).toBe(422);
  }
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({
    data: null,
    error: { code: "PT409", message: "x", details: "first_purchase_too_late" },
  });
  const late = await POST(
    request({
      action: "payment.refund",
      requestId: "55555555-5555-4555-8555-555555555555",
      paymentId: payment,
      askedOn: "2026-11-20",
      reasonCode: "first_purchase_cancelled",
      ozowReference: "OZ-FIRST-2",
      reason: "First purchase cancelled by email",
    })
  );
  expect(late.status).toBe(409);
  expect(await late.json()).toMatchObject({
    error:
      "The customer asked after the 5 business days for cancelling a first purchase. Choose another reason if one applies.",
  });
});
