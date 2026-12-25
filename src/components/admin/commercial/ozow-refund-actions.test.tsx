import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentsPanel, type AdminPaymentRow } from "./partners-panel";
import { OzowRefundAttention, type OzowRefundRow } from "./ozow-refund-actions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("@/lib/utils/csrf", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

const account = "11111111-1111-4111-8111-111111111111";
const payment: AdminPaymentRow = {
  id: "22222222-2222-4222-8222-222222222222",
  user_id: account,
  area: "all",
  amount_cents: 6900,
  status: "complete",
  created_at: "2026-11-13T08:00:00Z",
  description: "Individual slot, 30 days",
  fulfillment_status: "fulfilled",
  merchant_reference: "abc123",
  activated_at: null,
  lines: [],
  refund_request: null,
};
const record = (overrides: Partial<OzowRefundRow> = {}): OzowRefundRow => ({
  id: "44444444-4444-4444-8444-444444444444",
  payment_id: payment.id,
  line_id: null,
  channel: "api",
  status: "sent",
  amount_cents: 6900,
  reason_code: "duplicate",
  requested_at: "2026-11-13T08:30:00Z",
  sent_at: "2026-11-13T08:30:00Z",
  failure_reason: null,
  ozow_refund_id: null,
  ozow_status: null,
  send_attempts: 1,
  ozow_missing_at: null,
  requested_by_me: false,
  ...overrides,
});

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // Five days after the payments below: inside Ozow's 13 days for a refund.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T08:00:00Z"));
  fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data: { status: "sent", answered: true } }),
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true)
  );
  vi.stubGlobal(
    "prompt",
    vi.fn(() => "Ozow has no such refund")
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const sent = () => JSON.parse(fetch.mock.calls[0][1].body);

describe("refunds through Ozow", () => {
  it("keeps today's reference form while switched off", () => {
    render(<PaymentsPanel canRefund payments={[payment]} />);
    expect(screen.getByRole("button", { name: "Record refund" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refund through Ozow" })).toBeNull();
  });

  it("sends a refund through Ozow without asking for a reference", async () => {
    render(
      <PaymentsPanel
        canRefund
        payments={[payment]}
        ozow={{ api: true, retired: false, refundable: [payment.id], records: [] }}
      />
    );
    expect(screen.queryByRole("button", { name: "Record refund" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refund through Ozow" }));
    const form = screen.getByRole("form", { name: /Refund through Ozow of/ });
    expect(within(form).queryByText(/reference/i)).toBeNull();
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "duplicate" } });
    fireEvent.change(within(form).getByPlaceholderText("Why is this change being made?"), {
      target: { value: "Paid twice by mistake" },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(fetch.mock.calls[0][0]).toBe("/api/admin/payments/ozow-refunds");
    expect(sent()).toEqual({
      action: "refund.request",
      paymentId: payment.id,
      lineId: null,
      reasonCode: "duplicate",
      reason: "Paid twice by mistake",
    });
  });

  it("records a dashboard refund with Ozow's refund id", async () => {
    render(
      <PaymentsPanel
        canRefund
        payments={[payment]}
        ozow={{ api: true, retired: false, refundable: [payment.id], records: [] }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Recorded in the Ozow dashboard" }));
    const form = screen.getByRole("form", { name: /Ozow dashboard refund of/ });
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "billing_error" } });
    fireEvent.change(within(form).getByPlaceholderText("The refund's id in the Ozow dashboard"), {
      target: { value: "b1fa5055-19c5-41ab-86dd-15272d103455" },
    });
    fireEvent.change(within(form).getByPlaceholderText("Why is this change being made?"), {
      target: { value: "Refunded by hand in Ozow" },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()).toMatchObject({
      action: "refund.dashboard",
      ozowRefundId: "b1fa5055-19c5-41ab-86dd-15272d103455",
    });
  });

  it("switched off after Ozow refunds were used: only the dashboard record and chargebacks", () => {
    render(
      <PaymentsPanel
        canRefund
        payments={[payment]}
        ozow={{ api: false, retired: true, refundable: [payment.id], records: [] }}
      />
    );
    expect(screen.queryByRole("button", { name: "Refund through Ozow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record refund" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Recorded in the Ozow dashboard" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record chargeback" })).toBeInTheDocument();
  });

  it("says until when Ozow refunds a payment; after that, no refund through Ozow is offered", () => {
    const view = { api: true, retired: true, refundable: [payment.id], records: [] };
    const first = render(<PaymentsPanel canRefund payments={[payment]} ozow={view} />);
    // Paid 13 Nov 08:00 UTC: 13 days later is 26 Nov (South African time).
    expect(screen.getByText(/Ozow refund possible until 26 Nov 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refund through Ozow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paid back by bank transfer" })).toBeInTheDocument();
    first.unmount();
    vi.setSystemTime(new Date("2026-11-26T08:00:00Z"));
    render(<PaymentsPanel canRefund payments={[payment]} ozow={view} />);
    expect(
      screen.getByText(
        /Ozow's 13 days for a refund ended 26 Nov 2026: pay it back by bank transfer/
      )
    ).toBeInTheDocument();
    // Ozow would refuse it: only the ways that still work stay offered.
    expect(screen.queryByRole("button", { name: "Refund through Ozow" })).toBeNull();
    expect(screen.getByRole("button", { name: "Record chargeback" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paid back by bank transfer" })).toBeInTheDocument();
    // A refund already made in the Ozow dashboard is still recorded.
    expect(
      screen.getByRole("button", { name: "Recorded in the Ozow dashboard" })
    ).toBeInTheDocument();
  });

  it("stops offering slot refunds through Ozow too, by the server's own date", () => {
    const slot = (n: number) => ({
      id: `3333333${n}-3333-4333-8333-333333333333`,
      line_number: n,
      amount_cents: 6900,
      status: "open",
      reversal_kind: null,
    });
    const left = (until: string) => [
      {
        payment_id: payment.id,
        refunded_cents: 0,
        left_cents: 13800,
        ozow_refund_until: until,
        first_purchase: false,
        first_purchase_ask_until: null,
        lines: [],
      },
    ];
    const panel = (until: string) => (
      <PaymentsPanel
        canRefund
        payments={[{ ...payment, amount_cents: 13800, lines: [slot(1), slot(2)] }]}
        ozow={{ api: true, retired: true, refundable: [payment.id], records: [] }}
        refundsLeft={left(until)}
      />
    );
    const { rerender } = render(panel("2026-11-20T08:00:00Z"));
    expect(screen.getAllByRole("button", { name: "Refund this slot through Ozow" })).toHaveLength(
      2
    );
    rerender(panel("2026-11-17T08:00:00Z"));
    expect(screen.getByText(/ended 17 Nov 2026/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refund this slot through Ozow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refund through Ozow" })).toBeNull();
    for (const name of [
      "Slot recorded in the Ozow dashboard",
      "Slot paid back by bank transfer",
      "Slot chargeback",
    ])
      expect(screen.getAllByRole("button", { name })).toHaveLength(2);
  });

  describe("the outcome stays on screen", () => {
    const view = { api: true, retired: false, refundable: [payment.id], records: [] };
    const refund = () => {
      fireEvent.click(screen.getByRole("button", { name: "Refund through Ozow" }));
      const form = screen.getByRole("form", { name: /Refund through Ozow of/ });
      fireEvent.change(within(form).getByRole("combobox"), { target: { value: "duplicate" } });
      fireEvent.change(within(form).getByPlaceholderText("Why is this change being made?"), {
        target: { value: "Paid twice by mistake" },
      });
      fireEvent.submit(form);
    };
    const row = () => document.getElementById(`payment-${payment.id}`)!;

    it("beside the payment after the form closes and the page refreshes", async () => {
      const { rerender } = render(<PaymentsPanel canRefund payments={[payment]} ozow={view} />);
      refund();
      expect(await within(row()).findByRole("status")).toHaveTextContent(
        "Ozow accepted the refund"
      );
      await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
      expect(refresh).toHaveBeenCalled();
      rerender(
        <PaymentsPanel
          canRefund
          payments={[{ ...payment }]}
          ozow={{ ...view, records: [record()] }}
        />
      );
      expect(within(row()).getByRole("status")).toHaveTextContent("Ozow accepted the refund");
      // The payment left the list: the outcome is still shown, with its id.
      rerender(<PaymentsPanel canRefund payments={[]} ozow={view} />);
      expect(screen.getByRole("status")).toHaveTextContent(
        `Payment ${payment.id}: Ozow accepted the refund`
      );
    });

    it("as an error when Ozow refused the refund", async () => {
      fetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { status: "failed", answered: true, sent: true } }),
      });
      render(<PaymentsPanel canRefund payments={[payment]} ozow={view} />);
      refund();
      expect(await within(row()).findByRole("alert")).toHaveTextContent(
        "Ozow did not accept the refund"
      );
      await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
      expect(within(row()).getByRole("alert")).toBeInTheDocument();
      expect(within(row()).queryByRole("status")).toBeNull();
    });

    it("after a refund is closed and leaves the list of refunds that need staff", async () => {
      const waiting = record({ status: "approved", sent_at: null, send_attempts: 0 });
      const { rerender } = render(<OzowRefundAttention records={[waiting]} />);
      fireEvent.click(screen.getByRole("button", { name: "Close: never reached Ozow" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Closed. Nothing was refunded");
      rerender(<OzowRefundAttention records={[]} />);
      expect(screen.getByRole("status")).toHaveTextContent(
        `Payment ${payment.id}: Closed. Nothing was refunded`
      );
    });
  });

  it("says the minimum when the reason for closing is too short, and sends nothing", () => {
    vi.stubGlobal(
      "prompt",
      vi.fn(() => " no ")
    );
    const alert = vi.fn();
    vi.stubGlobal("alert", alert);
    render(
      <OzowRefundAttention
        records={[record({ status: "approved", sent_at: null, send_attempts: 0 })]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Close: never reached Ozow" }));
    expect(alert).toHaveBeenCalledWith(
      "The reason must be at least 5 characters. Nothing was changed."
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("links a refund that needs staff to its payment only when it is on the page", () => {
    const { rerender } = render(
      <OzowRefundAttention records={[record()]} listedPayments={[payment.id]} />
    );
    expect(screen.getByRole("link", { name: payment.id })).toHaveAttribute(
      "href",
      `#payment-${payment.id}`
    );
    rerender(<OzowRefundAttention records={[record()]} listedPayments={[]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(new RegExp(payment.id))).toBeInTheDocument();
  });

  it("offers the renewal reason through Ozow only on a renewal", () => {
    const view = { api: true, retired: false, refundable: [payment.id], records: [] };
    render(
      <PaymentsPanel
        canRefund
        payments={[{ ...payment, description: "Renewal: Individual slot, 30 days" }]}
        ozow={view}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Refund through Ozow" }));
    const form = screen.getByRole("form", { name: "Refund through Ozow of this payment" });
    expect(
      within(within(form).getByLabelText("Reason"))
        .getAllByRole("option")
        .map((option) => option.getAttribute("value"))
    ).toContain("renewal_cancelled_before_start");
  });

  it("says nothing was sent when an approved refund failed before reaching Ozow", async () => {
    fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { status: "failed", answered: false, sent: false } }),
    });
    const waiting = record({ status: "awaiting_approval", sent_at: null, send_attempts: 0 });
    render(
      <PaymentsPanel
        canRefund
        payments={[
          {
            ...payment,
            refund_request: {
              id: waiting.id,
              line_id: null,
              kind: "refunded",
              reason_code: "duplicate",
              amount_cents: 6900,
              ozow_reference: `vm-refund-${waiting.id}`,
              requested_at: waiting.requested_at,
              requested_by_me: false,
            },
          },
        ]}
        ozow={{ api: true, retired: true, refundable: [payment.id], records: [waiting] }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve and send to Ozow" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nothing was sent to Ozow/);
    expect(screen.queryByText(/Ozow did not accept/)).toBeNull();
  });

  it("offers no refund while one is on its way through Ozow, and shows its state", () => {
    render(
      <PaymentsPanel
        canRefund
        payments={[payment]}
        ozow={{ api: true, retired: false, refundable: [payment.id], records: [record()] }}
      />
    );
    expect(screen.queryByRole("button", { name: "Refund through Ozow" })).toBeNull();
    expect(screen.getByText("sent to Ozow")).toBeInTheDocument();
  });

  it("lets another staff member close an approved refund that was never sent", async () => {
    render(
      <OzowRefundAttention
        records={[
          record({ status: "approved", sent_at: null, send_attempts: 0 }),
          record({
            id: "55555555-5555-4555-8555-555555555555",
            status: "failed",
            failure_reason: "ozow_failed",
          }),
        ]}
      />
    );
    expect(screen.getByText("Refunds that need staff (2)")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Close: never reached Ozow" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()).toEqual({
      action: "refund.close",
      requestId: "44444444-4444-4444-8444-444444444444",
      reason: "Ozow has no such refund",
    });
  });

  it("comes into view when the page was opened for the refunds, and only then", () => {
    const scroll = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const { container, unmount } = render(<OzowRefundAttention records={[record()]} />);
      expect(container.querySelector("#refunds")).toContainElement(
        screen.getByText("Refunds that need staff (1)")
      );
      expect(scroll).not.toHaveBeenCalled();
      unmount();

      window.location.hash = "#refunds";
      const { rerender } = render(<OzowRefundAttention records={[record()]} />);
      expect(scroll).toHaveBeenCalledOnce();
      // The page's own refresh never moves someone who has scrolled on.
      rerender(<OzowRefundAttention records={[record(), record({ id: "other" })]} />);
      expect(scroll).toHaveBeenCalledOnce();
    } finally {
      window.location.hash = "";
      Element.prototype.scrollIntoView = before;
    }
  });
});
