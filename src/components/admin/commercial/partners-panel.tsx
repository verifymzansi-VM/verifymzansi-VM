"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPlanPrice } from "@/lib/constants/pricing";
import { PARTNER_MIN_PAYOUT_CENTS, PARTNER_RATE_BPS } from "@/lib/partners/partner-agreement";
import type { StaffRefundsLeft } from "@/lib/foundation/staff-payments";
import type { RefundRoom } from "./refund-amount";
import {
  ActionMessage,
  AdminCard,
  ReasonField,
  SubmitButton,
  askReason,
  askText,
  readForm,
  useCommercialAction,
  type ActionOutcome,
} from "./commercial-action";
import {
  REFUND_REASON_LABELS,
  RefundForm,
  isRenewalPayment,
  type RefundTarget,
} from "./payment-actions";
import {
  OzowApproveButton,
  OzowRefundForm,
  OzowRefundRecords,
  ozowRefundWindowEnds,
  paymentRowId,
  type OzowRefundTarget,
  type OzowRefundsView,
} from "./ozow-refund-actions";

export interface AdminPartner {
  id: string;
  user_id: string;
  code: string;
  status: string;
  displayName: string | null;
  referrals: number;
  /** When and under what name the partner accepted the partner agreement. */
  agreementAcceptedAt: string | null;
  agreementSignedName: string | null;
  /** Approved commission less refunds to take back; below zero while a
   * clawback is larger than what is approved. */
  dueCents: number;
}

export interface AdminCommission {
  id: string;
  partner_id: string;
  partnerCode: string;
  base_cents: number;
  amount_cents: number;
  rate_bps: number;
  status: string;
  requires_manual_approval: boolean;
  eligible_at: string;
  created_at: string;
  paymentStatus: string | null;
}

const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeZone: "Africa/Johannesburg",
});
const input = "mt-1 block w-full rounded-md border border-input bg-muted p-2 text-foreground";

/** Plain words for a commission's state. */
const COMMISSION_STATUS_WORDS: Record<string, string> = {
  PENDING: "waiting",
  APPROVED: "approved",
  PAID: "paid",
  REVERSED: "reversed",
};
/** A payment's state in the words the payments list uses. */
const paymentStatusWords = (status: string) => (status === "complete" ? "paid" : status);

export function PartnersPanel({
  partners,
  commissions,
  appUrl,
}: {
  partners: AdminPartner[];
  commissions: AdminCommission[];
  appUrl: string;
}) {
  const create = useCommercialAction();
  const rowAction = useCommercialAction();
  const commissionAction = useCommercialAction();
  const rowBusy = rowAction.busy || commissionAction.busy;
  // One request id per partner's payout, kept until it is recorded: trying
  // again after a lost answer returns the first payout instead of a second.
  const payoutIds = useRef(new Map<string, string>());
  const payoutIdFor = (partnerId: string) => {
    const known = payoutIds.current.get(partnerId);
    if (known) return known;
    const fresh = crypto.randomUUID();
    payoutIds.current.set(partnerId, fresh);
    return fresh;
  };
  async function recordPayout(partner: AdminPartner) {
    const amount = formatPlanPrice(partner.dueCents);
    const reference = askText(
      `Bank transfer reference for ${amount} to ${partner.code} (at least 3 characters)`,
      3,
      "reference"
    );
    if (!reference) return;
    const reason = askReason();
    if (!reason) return;
    const recorded = await rowAction.run(
      {
        action: "partner.payout",
        partnerId: partner.id,
        expectedCents: partner.dueCents,
        reference,
        requestId: payoutIdFor(partner.id),
        reason,
      },
      // The recorded payout's own amount: a repeated request returns the
      // first payout, which is what the EFT must match.
      (data) =>
        `Payout recorded. Now make the EFT for exactly ${formatPlanPrice(
          Number((data as { amount_cents: number | string }).amount_cents)
        )}.`
    );
    if (recorded) payoutIds.current.delete(partner.id);
  }

  return (
    <div className="space-y-6">
      <AdminCard
        title="Add a partner / agent"
        description={`Every partner earns ${PARTNER_RATE_BPS / 100}% of what the businesses they referred pay for their own slots and packages, excluding VAT, for 12 months after each business's first payment. No commission on free posts, Business Sponsor or government contracts, own purchases or refunded payments. The partner accepts the partner agreement on their partner page before you activate them.`}
      >
        <form
          className="grid gap-3 sm:grid-cols-3 sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const form = readForm(event.currentTarget);
            void create.run(
              {
                action: "partner.manage",
                userId: form.userId,
                operation: "create",
                values: {
                  code: form.code.toUpperCase(),
                  notes: form.notes || undefined,
                },
                reason: form.reason,
              },
              "Partner created"
            );
          }}
        >
          <label className="text-sm sm:col-span-2">
            Partner account ID
            <input name="userId" required pattern="[0-9a-fA-F-]{36}" className={input} />
          </label>
          <label className="text-sm">
            Referral code
            <input name="code" required pattern="[A-Za-z0-9]{4,16}" className={input} />
          </label>
          <label className="text-sm sm:col-span-3">
            Notes
            <input name="notes" maxLength={1000} className={input} />
          </label>
          <div className="sm:col-span-2">
            <ReasonField />
          </div>
          <SubmitButton busy={create.busy}>Create partner</SubmitButton>
        </form>
        <ActionMessage message={create.message} />
      </AdminCard>

      <AdminCard title={`Partners (${partners.length})`}>
        <ActionMessage message={rowAction.message} />
        <ul className="grid gap-3 md:grid-cols-2">
          {partners.map((partner) => (
            <li key={partner.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{partner.displayName ?? "Partner"}</p>
                <Badge variant="outline">{partner.code}</Badge>
                <Badge variant={partner.status === "active" ? "default" : "secondary"}>
                  {partner.status}
                </Badge>
              </div>
              <p className="break-all text-xs text-muted-foreground">
                {appUrl}/?ref={partner.code} · {partner.referrals} referred accounts
              </p>
              <p className="text-xs text-muted-foreground">
                {partner.agreementAcceptedAt
                  ? `Agreement accepted ${date.format(new Date(partner.agreementAcceptedAt))} by ${partner.agreementSignedName ?? "the partner"}`
                  : "Agreement not accepted yet"}
              </p>
              <p className="text-sm">
                {partner.dueCents < 0
                  ? `Refunds to take back: ${formatPlanPrice(-partner.dueCents)}`
                  : `Due now: ${formatPlanPrice(partner.dueCents)}`}
              </p>
              <span className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-10"
                  disabled={rowBusy}
                  onClick={() => {
                    const reason = askReason();
                    if (reason)
                      void rowAction.run({
                        action: "partner.manage",
                        userId: partner.user_id,
                        operation: partner.status === "active" ? "suspend" : "activate",
                        values: {},
                        reason,
                      });
                  }}
                >
                  {partner.status === "active" ? "Suspend" : "Activate"}
                </Button>
                {partner.dueCents >= PARTNER_MIN_PAYOUT_CENTS ? (
                  <Button
                    size="sm"
                    className="h-10"
                    disabled={rowBusy}
                    onClick={() => void recordPayout(partner)}
                  >
                    Record payout
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          {partners.length === 0 ? (
            <li className="text-sm text-muted-foreground">No partners yet.</li>
          ) : null}
        </ul>
      </AdminCard>

      <AdminCard
        title="Commissions"
        description="Each commission waits 30 days and is then approved automatically if the payment is still collected. Approved commission is paid by a monthly payout from R100 (see each partner above)."
      >
        <ActionMessage message={commissionAction.message} />
        <ul className="space-y-2">
          {commissions.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm"
            >
              <Badge variant="outline">{c.partnerCode}</Badge>
              <span className="font-semibold">{formatPlanPrice(c.amount_cents)}</span>
              <span className="text-muted-foreground">
                of {formatPlanPrice(c.base_cents)} at {c.rate_bps / 100}% ·{" "}
                {date.format(new Date(c.created_at))} · payment{" "}
                {c.paymentStatus ? paymentStatusWords(c.paymentStatus) : "unknown"}
              </span>
              <Badge variant={c.status === "REVERSED" ? "secondary" : "default"}>
                {COMMISSION_STATUS_WORDS[c.status] ?? c.status.toLowerCase()}
              </Badge>
              {c.requires_manual_approval ? (
                <Badge variant="secondary">Manual approval</Badge>
              ) : null}
              <span className="ml-auto flex flex-wrap gap-2">
                {c.status === "PENDING" ? (
                  <Button
                    size="sm"
                    className="h-10"
                    disabled={rowBusy}
                    onClick={() => {
                      const reason = askReason();
                      if (reason)
                        void commissionAction.run(
                          {
                            action: "commission.manage",
                            commissionId: c.id,
                            operation: "approve",
                            values: {},
                            reason,
                          },
                          `Commission of ${formatPlanPrice(c.amount_cents)} for ${c.partnerCode} approved`
                        );
                    }}
                  >
                    Approve
                  </Button>
                ) : null}
                {c.status === "PENDING" || c.status === "APPROVED" || c.status === "PAID" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-10 text-destructive"
                    disabled={rowBusy}
                    onClick={() => {
                      const reason = askReason();
                      if (reason)
                        void commissionAction.run(
                          {
                            action: "commission.manage",
                            commissionId: c.id,
                            operation: "reverse",
                            values: {},
                            reason,
                          },
                          `Commission of ${formatPlanPrice(c.amount_cents)} for ${c.partnerCode} reversed`
                        );
                    }}
                  >
                    Reverse
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          {commissions.length === 0 ? (
            <li className="text-sm text-muted-foreground">No commissions yet.</li>
          ) : null}
        </ul>
      </AdminCard>
    </div>
  );
}

export interface AdminPaymentRow {
  id: string;
  /** Null once the paying account was erased (the payment is kept, unlinked). */
  user_id: string | null;
  area: string;
  amount_cents: number;
  status: string;
  created_at: string;
  description: string;
  /** Delivery status (new backend): whether what was paid for was given. */
  fulfillment_status?: string;
  merchant_reference?: string;
  activated_at?: string | null;
  /** Set when staff recorded this payment from a cleared bank transfer. */
  bank_transfer?: { bank_reference: string; cleared_on: string } | null;
  lines?: {
    id: string;
    line_number: number;
    amount_cents: number;
    status: string;
    reversal_kind: string | null;
  }[];
  refund_request?: {
    id: string;
    line_id: string | null;
    kind: "refunded" | "chargeback";
    reason_code: keyof typeof REFUND_REASON_LABELS;
    amount_cents: number;
    ozow_reference: string;
    requested_at: string;
    requested_by_me: boolean;
  } | null;
}

/** The refund form a request id belongs to: what is refunded, and how. */
const refundFormKey = (form: RefundTarget) =>
  `${form.scope}:${form.id}:${form.kind}:${form.method ?? ""}`;
const ozowFormKey = (form: OzowRefundTarget) =>
  `ozow:${form.mode}:${form.paymentId}:${form.lineId ?? ""}`;

export function PaymentsPanel({
  payments,
  canRefund,
  ozow,
  refundsLeft,
}: {
  payments: AdminPaymentRow[];
  canRefund: boolean;
  /** Refunds through Ozow: set when the database has them (see the page). */
  ozow?: OzowRefundsView;
  /** What is left to refund per payment and slot, when the page could read
   * it: refunds can then be part of it, and a first purchase can be
   * cancelled (20261125133916_staff_part_refunds.sql). */
  refundsLeft?: StaffRefundsLeft[];
}) {
  const { run, busy, message } = useCommercialAction();
  const leftById = new Map((refundsLeft ?? []).map((item) => [item.payment_id, item]));
  const [form, setForm] = useState<RefundTarget | null>(null);
  const [ozowForm, setOzowForm] = useState<OzowRefundTarget | null>(null);
  // The outcome of the last refund through Ozow, by payment: it stays on the
  // payment's row after the form closes and the page refreshes.
  const [ozowOutcomes, setOzowOutcomes] = useState<Record<string, ActionOutcome | null>>({});
  const ozowOutcomeFor = (paymentId: string) => (outcome: ActionOutcome | null) =>
    setOzowOutcomes((known) => ({ ...known, [paymentId]: outcome }));
  // A payment that left the list on refresh (a filter, another page).
  const unlistedOutcomes = Object.entries(ozowOutcomes).filter(
    ([id]) => !payments.some((p) => p.id === id)
  );
  // When the page was opened, by this device's clock. Once Ozow's 13 days are
  // over, sending a refund through Ozow is no longer offered; a refund made in
  // the Ozow dashboard, a bank transfer and a chargeback stay. The database
  // still decides (outside_refund_window).
  const [openedAt] = useState(() => Date.now());
  // One request id per refund form (payment or slot, and way), kept until the
  // refund is recorded: opening the form again after a lost answer sends the
  // same id, so the database returns the first refund instead of a second one.
  const requestIds = useRef(new Map<string, string>());
  const requestIdFor = (key: string) => {
    const known = requestIds.current.get(key);
    if (known) return known;
    const fresh = crypto.randomUUID();
    requestIds.current.set(key, fresh);
    return fresh;
  };
  const [formRequestId, setFormRequestId] = useState("");
  const [ozowRequestId, setOzowRequestId] = useState("");
  const openForm = (target: RefundTarget) => {
    setFormRequestId(requestIdFor(refundFormKey(target)));
    setForm(target);
  };
  const openOzowForm = (target: OzowRefundTarget) => {
    setOzowRequestId(requestIdFor(ozowFormKey(target)));
    setOzowForm(target);
  };
  return (
    <AdminCard
      title="Recent payments"
      description={
        ozow?.api
          ? "Refunds and chargebacks withdraw the paid visibility, revoke the posting slot, reverse partner commission and are audited. A refund through Ozow is sent to Ozow by the server and takes effect when Ozow confirms it. Record a chargeback with Ozow's reference."
          : "Refunds and chargebacks withdraw the paid visibility, revoke the posting slot, reverse partner commission and are audited. Refund the money in Ozow first, then record it here with Ozow's reference."
      }
    >
      <ActionMessage message={message} />
      {unlistedOutcomes.map(([id, outcome]) =>
        outcome ? (
          <ActionMessage
            key={id}
            message={{ ...outcome, text: `Payment ${id}: ${outcome.text}` }}
          />
        ) : null
      )}
      <ul className="space-y-2">
        {payments.map((p) => {
          const lines = p.lines ?? [];
          const request = p.refund_request ?? null;
          const paidNotDelivered =
            p.status === "complete" && p.fulfillment_status === "needs_reconciliation";
          const slotReversed = lines.some((line) => line.status === "reversed");
          const priorCents = lines
            .filter((line) => line.status === "reversed")
            .reduce((sum, line) => sum + line.amount_cents, 0);
          const ozowRecords = ozow ? ozow.records.filter((r) => r.payment_id === p.id) : [];
          const left = leftById.get(p.id);
          const onlyLine = left?.lines.length === 1 ? left.lines[0] : undefined;
          const paymentRoom: RefundRoom | undefined = left
            ? {
                leftCents: left.left_cents,
                refundedCents: left.refunded_cents,
                firstPurchaseAskUntil: left.first_purchase ? left.first_purchase_ask_until : null,
                startsAt: onlyLine?.starts_at ?? null,
                endsAt: onlyLine?.ends_at ?? null,
                paidDays: onlyLine?.paid_days ?? null,
                lostDays: onlyLine?.lost_days ?? 0,
                noticeEndsOn: left.notice_ends_on ?? null,
              }
            : undefined;
          const lineRoom = (lineId: string): RefundRoom | undefined => {
            const slot = left?.lines.find((line) => line.line_id === lineId);
            return left && slot
              ? {
                  leftCents: slot.left_cents,
                  refundedCents: left.refunded_cents,
                  firstPurchaseAskUntil: null,
                  startsAt: slot.starts_at,
                  endsAt: slot.ends_at,
                  paidDays: slot.paid_days ?? null,
                  lostDays: slot.lost_days ?? 0,
                  noticeEndsOn: left.notice_ends_on ?? null,
                }
              : undefined;
          };
          // Ozow refund paths, only for payments paid through Ozow: while
          // switched on, or once typed references retired for them.
          const throughOzow =
            ozow !== undefined && (ozow.api || ozow.retired) && ozow.refundable.includes(p.id);
          // Ozow refunds only within 13 days of the payment; after that the
          // money is paid back by bank transfer and recorded with the bank
          // reference (refunds only; chargebacks keep Ozow's reference).
          const ozowWindowEnds = left?.ozow_refund_until
            ? new Date(left.ozow_refund_until)
            : ozowRefundWindowEnds(p.created_at);
          const ozowWindowDate = date.format(ozowWindowEnds);
          const ozowLate = openedAt >= ozowWindowEnds.getTime();
          const sendThroughOzow = throughOzow && ozow?.api === true && !ozowLate;
          const renewal = isRenewalPayment(p.description);
          const choices: {
            kind: "refunded" | "chargeback";
            method: "ozow" | "invoice" | "bank";
            label: string;
            slotLabel: string;
          }[] = p.bank_transfer
            ? [
                {
                  kind: "refunded",
                  method: "invoice",
                  label: "Record refund",
                  slotLabel: "Refund this slot",
                },
                {
                  kind: "chargeback",
                  method: "invoice",
                  label: "Record chargeback",
                  slotLabel: "Slot chargeback",
                },
              ]
            : [
                ...(throughOzow
                  ? []
                  : [
                      {
                        kind: "refunded" as const,
                        method: "ozow" as const,
                        label: "Record refund",
                        slotLabel: "Refund this slot",
                      },
                    ]),
                {
                  kind: "refunded",
                  method: "bank",
                  label: "Paid back by bank transfer",
                  slotLabel: "Slot paid back by bank transfer",
                },
                {
                  kind: "chargeback",
                  method: "ozow",
                  label: "Record chargeback",
                  slotLabel: "Slot chargeback",
                },
              ];
          const inFlight = ozowRecords.some((r) => r.status === "approved" || r.status === "sent");
          const ozowRequest = request ? ozowRecords.find((r) => r.id === request.id) : undefined;
          const canReverse = canRefund && p.status === "complete" && !request && !inFlight;
          const openOzow = (
            mode: OzowRefundTarget["mode"],
            lineId: string | null,
            cents: number,
            label: string
          ) =>
            openOzowForm({
              mode,
              paymentId: p.id,
              lineId,
              amountCents: cents,
              priorCents,
              label,
              accountId: p.user_id,
              renewal,
              room: lineId ? lineRoom(lineId) : paymentRoom,
            });
          return (
            <li
              key={p.id}
              id={paymentRowId(p.id)}
              className="flex scroll-mt-20 flex-wrap items-center gap-2 rounded-lg border p-3 text-sm target:ring-2 target:ring-ring"
            >
              <span className="font-semibold">{formatPlanPrice(p.amount_cents)}</span>
              <span>{p.description}</span>
              <Badge variant={p.status === "complete" ? "default" : "secondary"}>
                {paymentStatusWords(p.status)}
              </Badge>
              {paidNotDelivered ? (
                <Badge variant="destructive">not delivered</Badge>
              ) : p.status === "complete" && p.fulfillment_status === "fulfilled" ? (
                <Badge variant="secondary">delivered</Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {date.format(new Date(p.created_at))} · {p.user_id}
                {p.bank_transfer
                  ? ` · Bank transfer ${p.bank_transfer.bank_reference}, cleared ${p.bank_transfer.cleared_on}`
                  : p.merchant_reference
                    ? ` · Ref ${p.merchant_reference}`
                    : ""}
                {p.activated_at
                  ? ` · Activated by staff ${date.format(new Date(p.activated_at))}`
                  : ""}
                {!p.bank_transfer && canReverse
                  ? ozowLate
                    ? ` · Ozow's 13 days for a refund ended ${ozowWindowDate}: pay it back by bank transfer`
                    : ` · Ozow refund possible until ${ozowWindowDate}`
                  : ""}
              </span>
              {canRefund && paidNotDelivered && !request ? (
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    className="h-10"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          "Activate what was paid for? The member gets it now, and it is audited."
                        )
                      )
                        return;
                      const reason = askReason();
                      if (reason)
                        void run(
                          { action: "payment.activate", paymentId: p.id, reason },
                          "Activated: the member now has what they paid for"
                        );
                    }}
                  >
                    Activate what was paid for
                  </Button>
                </span>
              ) : null}
              {canReverse && !slotReversed ? (
                <span className={paidNotDelivered ? "flex gap-2" : "ml-auto flex flex-wrap gap-2"}>
                  {throughOzow ? (
                    <>
                      {sendThroughOzow ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-10"
                          disabled={busy}
                          onClick={() =>
                            openOzow(
                              "api",
                              null,
                              p.amount_cents,
                              lines.length > 1 ? "the whole order" : "this payment"
                            )
                          }
                        >
                          Refund through Ozow
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-10"
                        disabled={busy}
                        onClick={() =>
                          openOzow(
                            "dashboard",
                            null,
                            p.amount_cents,
                            lines.length > 1 ? "the whole order" : "this payment"
                          )
                        }
                      >
                        Recorded in the Ozow dashboard
                      </Button>
                    </>
                  ) : null}
                  {choices.map((choice) => (
                    <Button
                      key={choice.label}
                      size="sm"
                      variant="outline"
                      className="h-10"
                      disabled={busy}
                      onClick={() =>
                        openForm({
                          scope: "payment",
                          id: p.id,
                          kind: choice.kind,
                          amountCents: p.amount_cents,
                          priorCents,
                          label: lines.length > 1 ? `the whole order` : "this payment",
                          accountId: p.user_id,
                          method: choice.method,
                          ozowRefundUntil: ozowWindowDate,
                          renewal,
                          room: paymentRoom,
                        })
                      }
                    >
                      {choice.label}
                    </Button>
                  ))}
                </span>
              ) : null}
              {lines.length > 1 ? (
                <ul className="w-full space-y-1 border-t pt-2" aria-label="Slots in this payment">
                  {lines.map((line) => (
                    <li key={line.id} className="flex flex-wrap items-center gap-2">
                      <span>
                        Slot {line.line_number} · {formatPlanPrice(line.amount_cents)}
                      </span>
                      {line.status === "reversed" ? (
                        <Badge variant="secondary">{line.reversal_kind ?? "reversed"}</Badge>
                      ) : null}
                      {canReverse && line.status === "open" ? (
                        <span className="ml-auto flex flex-wrap gap-2">
                          {throughOzow ? (
                            <>
                              {sendThroughOzow ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-10"
                                  disabled={busy}
                                  onClick={() =>
                                    openOzow(
                                      "api",
                                      line.id,
                                      line.amount_cents,
                                      `slot ${line.line_number}`
                                    )
                                  }
                                >
                                  Refund this slot through Ozow
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-10"
                                disabled={busy}
                                onClick={() =>
                                  openOzow(
                                    "dashboard",
                                    line.id,
                                    line.amount_cents,
                                    `slot ${line.line_number}`
                                  )
                                }
                              >
                                Slot recorded in the Ozow dashboard
                              </Button>
                            </>
                          ) : null}
                          {choices.map((choice) => (
                            <Button
                              key={choice.slotLabel}
                              size="sm"
                              variant="outline"
                              className="h-10"
                              disabled={busy}
                              onClick={() =>
                                openForm({
                                  scope: "slot",
                                  id: line.id,
                                  kind: choice.kind,
                                  amountCents: line.amount_cents,
                                  priorCents,
                                  label: `slot ${line.line_number}`,
                                  accountId: p.user_id,
                                  method: choice.method,
                                  ozowRefundUntil: ozowWindowDate,
                                  renewal,
                                  paymentId: p.id,
                                  room: lineRoom(line.id),
                                })
                              }
                            >
                              {choice.slotLabel}
                            </Button>
                          ))}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {request ? (
                <div className="w-full space-y-2 rounded-lg border border-brand-gold-300 bg-brand-gold-50 p-3 dark:bg-brand-gold-900/20">
                  <p>
                    <span className="font-medium">
                      {request.kind === "refunded" ? "Refund" : "Chargeback"} of{" "}
                      {formatPlanPrice(request.amount_cents)} waiting for approval
                    </span>{" "}
                    <span className="text-muted-foreground">
                      · {REFUND_REASON_LABELS[request.reason_code]} ·{" "}
                      {ozowRequest?.channel === "api"
                        ? "sent through Ozow once approved"
                        : `${p.bank_transfer ? "Bank" : "Ozow"} ${request.ozow_reference}`}
                    </span>
                  </p>
                  {canRefund ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {ozowRequest?.channel === "api" ? (
                        <OzowApproveButton
                          requestId={request.id}
                          amountCents={request.amount_cents}
                          disabled={busy || request.requested_by_me}
                          onOutcome={ozowOutcomeFor(p.id)}
                        />
                      ) : (
                        <Button
                          size="sm"
                          className="h-10"
                          disabled={busy || request.requested_by_me}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Approve this refund of ${formatPlanPrice(request.amount_cents)}? It takes effect now.`
                              )
                            )
                              void run(
                                { action: "payment.refund_approve", requestId: request.id },
                                "Refund approved"
                              );
                          }}
                        >
                          Approve refund
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-10"
                        disabled={busy}
                        onClick={() => {
                          const reason = askReason();
                          if (reason)
                            void run(
                              { action: "payment.refund_decline", requestId: request.id, reason },
                              "Refund declined"
                            );
                        }}
                      >
                        {request.requested_by_me ? "Withdraw" : "Decline"}
                      </Button>
                      {request.requested_by_me ? (
                        <span className="text-xs text-muted-foreground">
                          You recorded it: another staff member must approve it.
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {form &&
              (form.scope === "slot" ? lines.some((l) => l.id === form.id) : form.id === p.id) ? (
                <RefundForm
                  key={`${form.scope}-${form.id}-${form.kind}-${form.method ?? ""}`}
                  target={form}
                  busy={busy}
                  run={run}
                  onDone={() => setForm(null)}
                  requestId={formRequestId}
                  onRecorded={() => requestIds.current.delete(refundFormKey(form))}
                />
              ) : null}
              {ozowForm && ozowForm.paymentId === p.id ? (
                <OzowRefundForm
                  key={`${ozowForm.mode}-${ozowForm.lineId ?? ozowForm.paymentId}`}
                  target={ozowForm}
                  onDone={() => setOzowForm(null)}
                  requestId={ozowRequestId}
                  onRecorded={() => requestIds.current.delete(ozowFormKey(ozowForm))}
                  onOutcome={ozowOutcomeFor(p.id)}
                />
              ) : null}
              {ozowOutcomes[p.id] ? (
                <div className="w-full">
                  <ActionMessage message={ozowOutcomes[p.id] ?? null} />
                </div>
              ) : null}
              <OzowRefundRecords records={ozowRecords} />
            </li>
          );
        })}
      </ul>
    </AdminCard>
  );
}
