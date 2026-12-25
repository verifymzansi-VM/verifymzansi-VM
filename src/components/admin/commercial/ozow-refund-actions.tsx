"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPlanPrice } from "@/lib/constants/pricing";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import {
  ActionMessage,
  AdminCard,
  ReasonField,
  SubmitButton,
  askReason,
  readForm,
  type ActionOutcome,
} from "./commercial-action";
import { REFUND_REASON_LABELS, refundReasonOptions } from "./payment-actions";
import { RefundAmountFields, readRefund, type RefundRoom } from "./refund-amount";

/**
 * Refunds through Ozow (shown only while OZOW_API_REFUNDS_ENABLED is on):
 * - "Refund through Ozow": the server sends the refund to Ozow once the
 *   approval rules pass; staff type no reference;
 * - "Recorded in the Ozow dashboard": an admin records a refund already made
 *   by hand in the Ozow dashboard, with Ozow's refund id;
 * - each payment shows its Ozow refunds and their state; refunds that failed,
 *   came back or are stuck are listed for staff at the top.
 */

/** One Ozow refund record as the staff page receives it. */
export type OzowRefundRow = {
  id: string;
  payment_id: string;
  line_id: string | null;
  channel: "api" | "dashboard";
  status:
    "awaiting_approval" | "approved" | "sent" | "applied" | "failed" | "returned" | "declined";
  amount_cents: number;
  reason_code: keyof typeof REFUND_REASON_LABELS;
  requested_at: string;
  sent_at: string | null;
  failure_reason: string | null;
  ozow_refund_id: string | null;
  ozow_status: string | null;
  send_attempts: number;
  ozow_missing_at: string | null;
  requested_by_me: boolean;
};

/** What the payments list needs to offer refunds through Ozow. */
export type OzowRefundsView = {
  /** Refunds through Ozow are switched on (OZOW_API_REFUNDS_ENABLED). */
  api: boolean;
  /** Typed references no longer refund Ozow payments (Ozow refunds were used). */
  retired: boolean;
  /** Payments paid through Ozow (only these can be refunded through it). */
  refundable: string[];
  records: OzowRefundRow[];
};

export type OzowRefundTarget = {
  mode: "api" | "dashboard";
  paymentId: string;
  /** One slot of the payment, or null for the whole payment. */
  lineId: string | null;
  amountCents: number;
  priorCents: number;
  label: string;
  /** Null once the paying account was erased. */
  accountId: string | null;
  /** A renewal payment: "Cancelled before the renewal started" is offered. */
  renewal?: boolean;
  /** What is left to refund: the amount can then be part of it. */
  room?: RefundRoom;
};

const APPROVAL_ABOVE_CENTS = 100_000;
/** Ozow refunds a payment only within 13 days of it (the database's
 * internal.ozow_refund_window, counted from the payment's created_at); after
 * that staff pay it back by bank transfer. */
const OZOW_REFUND_WINDOW_MS = 13 * 24 * 60 * 60 * 1000;

/** When the 13 days for a refund through Ozow end for a payment made at `createdAt`. */
export function ozowRefundWindowEnds(createdAt: string) {
  return new Date(Date.parse(createdAt) + OZOW_REFUND_WINDOW_MS);
}
const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

/** Plain words for each state of an Ozow refund. */
const OZOW_REFUND_STATUS_WORDS: Record<OzowRefundRow["status"], string> = {
  awaiting_approval: "waiting for approval",
  approved: "approved, sending to Ozow",
  sent: "sent to Ozow",
  applied: "refunded",
  failed: "failed at Ozow",
  returned: "came back from the bank",
  declined: "declined",
};
const FAILURE_WORDS: Record<string, string> = {
  ozow_refused: "Ozow refused it",
  ozow_auth: "Ozow refused the refund key",
  ozow_failed: "Ozow could not pay it (check the refund float)",
  ozow_cancelled: "cancelled at Ozow",
  ozow_invalid: "Ozow found it invalid",
  payment_changed: "the payment changed before it was sent",
  closed_by_staff: "closed by staff: it never reached Ozow",
  outside_refund_window:
    "too late for a refund through Ozow: pay it back by bank transfer and record the bank reference",
};

type RefundReply = {
  error?: string;
  code?: string;
  data?: { status?: unknown; answered?: unknown; sent?: unknown };
};

/** One POST to the Ozow refunds route (same-origin, CSRF header). */
async function postRefundAction(payload: Record<string, unknown>) {
  const response = await fetch("/api/admin/payments/ozow-refunds", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const reply = (await response.json().catch(() => ({}))) as RefundReply;
  return { ok: response.ok, reply };
}

/** Posts to the Ozow refunds route and refreshes the page. The outcome is
 * handed to the list (`say`), which keeps it on screen when the form closes or
 * the refresh removes the button. */
function useOzowRefundAction(say: (outcome: ActionOutcome | null) => void) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run(
    payload: Record<string, unknown>,
    outcome: (status: string, answered: boolean, sent: boolean) => ActionOutcome
  ) {
    setBusy(true);
    say(null);
    try {
      const { ok, reply } = await postRefundAction(payload);
      if (!ok) {
        // An expired or missing authenticator code: verify again, then return here.
        const stepUp = reply.code === "step_up_required" || reply.code === "mfa_required";
        if (stepUp) {
          const here = window.location.pathname + window.location.search;
          router.push(staffVerifyHref("/staff/two-step", here));
          return false;
        }
        say({ tone: "error", text: reply.error ?? "The refund could not be recorded." });
        router.refresh();
        return false;
      }
      say(
        outcome(
          String(reply.data?.status ?? ""),
          reply.data?.answered === true,
          reply.data?.sent === true
        )
      );
      router.refresh();
      return true;
    } catch {
      say({
        tone: "error",
        text: "Network error. Reload the page to see whether the refund was recorded before trying again.",
      });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy };
}

function outcomeText(status: string, answered: boolean, sent: boolean) {
  if (status === "awaiting_approval")
    return "Refund recorded. It waits for another staff member's approval, then goes to Ozow.";
  if (status === "sent" && answered)
    return "Ozow accepted the refund. The payment changes when Ozow confirms it is paid.";
  if (status === "sent")
    return "Refund sent to Ozow, but Ozow's answer has not arrived yet. Do not refund it again: it is checked automatically and listed under 'Refunds that need staff' if Ozow does not have it.";
  if (status === "applied") return "Ozow confirmed the refund. The payment is refunded.";
  if (status === "failed" && sent)
    return "Ozow did not accept the refund. It is listed under 'Refunds that need staff'.";
  if (status === "failed")
    return "Nothing was sent to Ozow: the payment changed, or the 13 days for a refund through Ozow passed. It is listed under 'Refunds that need staff' with what to do.";
  if (status === "returned")
    return "The refund came back from the bank. It is listed under 'Refunds that need staff'.";
  if (status === "declined") return "This refund was declined. Nothing was sent to Ozow.";
  return "Refund approved. It is sent to Ozow within 10 minutes.";
}

/** The answer in words, as an error when the refund did not go through. */
function refundOutcome(status: string, answered: boolean, sent: boolean): ActionOutcome {
  const refused = status === "failed" || status === "returned" || status === "declined";
  return { tone: refused ? "error" : "success", text: outcomeText(status, answered, sent) };
}

/** The closed list of reasons (the same labels as the reference form). */
function ReasonCodeField({
  renewal,
  firstPurchase,
  value,
  onChange,
}: {
  renewal: boolean;
  firstPurchase: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const options = refundReasonOptions(renewal, firstPurchase).map(([code, label]) => (
    <option value={code} key={code}>
      {label}
    </option>
  ));
  return (
    <label className="block text-sm">
      <span className="font-medium">Reason</span>
      <select
        required
        name="reasonCode"
        className="mt-1 block w-full rounded-md border border-input bg-muted p-2 text-foreground"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option disabled value="">
          Choose a reason
        </option>
        {options}
      </select>
    </label>
  );
}

/** The refund form for a refund through Ozow, or one made in the dashboard. */
export function OzowRefundForm({
  target,
  onDone,
  requestId,
  onRecorded,
  onOutcome,
}: {
  target: OzowRefundTarget;
  onDone: () => void;
  /** The list shows the outcome on the payment's row: this form closes. */
  onOutcome: (outcome: ActionOutcome | null) => void;
  /** The request id of this payment or slot, kept by the list until the
   * refund is recorded: sent again after a lost answer, even when the form is
   * opened again, so Ozow is never sent a second refund. */
  requestId: string;
  /** The refund was recorded: the list forgets its request id. */
  onRecorded?: () => void;
}) {
  const { run, busy } = useOzowRefundAction(onOutcome);
  const room = target.room;
  const [reasonCode, setReasonCode] = useState("");
  const [amountText, setAmountText] = useState(room ? (room.leftCents / 100).toFixed(2) : "");
  const [problem, setProblem] = useState<string | null>(null);
  const priorCents = room ? room.refundedCents : target.priorCents;
  const needsApproval = priorCents + target.amountCents > APPROVAL_ABOVE_CENTS;
  const dashboard = target.mode === "dashboard";
  return (
    <form
      className="w-full space-y-3 rounded-lg border bg-muted/40 p-3"
      aria-label={`${dashboard ? "Ozow dashboard refund" : "Refund through Ozow"} of ${target.label}`}
      onSubmit={async (event) => {
        event.preventDefault();
        const values = readForm(event.currentTarget);
        const read = readRefund(values, room, target.amountCents);
        setProblem("error" in read ? read.error : null);
        if ("error" in read) return;
        const amount = formatPlanPrice(read.cents);
        const waits = priorCents + read.cents > APPROVAL_ABOVE_CENTS;
        const keeps = read.keeps;
        if (
          !window.confirm(
            dashboard
              ? waits
                ? `Record the Ozow dashboard refund of ${amount}? It takes effect when another staff member approves it.`
                : `Record the Ozow dashboard refund of ${amount}? ${keeps ? "The slot keeps running." : "Paid visibility will be withdrawn."}`
              : waits
                ? `Refund ${amount} through Ozow? Another staff member must approve it before it is sent.`
                : `Send a refund of ${amount} to Ozow now? Ozow pays it from the refund float.`
          )
        )
          return;
        const done = await run(
          {
            action: dashboard ? "refund.dashboard" : "refund.request",
            paymentId: target.paymentId,
            lineId: target.lineId,
            reasonCode: values.reasonCode,
            reason: values.reason,
            ...(dashboard ? { ozowRefundId: values.ozowRefundId ?? "" } : {}),
            ...read.extras,
            ...(Object.keys(read.extras).length > 0 ? { requestId } : {}),
          },
          dashboard
            ? (status) => ({
                tone: "success",
                text:
                  status === "awaiting_approval"
                    ? "Dashboard refund recorded. It waits for another staff member's approval."
                    : "Dashboard refund recorded. The payment is refunded.",
              })
            : refundOutcome
        );
        if (done) {
          onRecorded?.();
          onDone();
        }
      }}
    >
      <p className="text-sm">
        <span className="font-medium">
          {dashboard ? "Refund made in the Ozow dashboard" : "Refund through Ozow"}: {target.label},{" "}
          {formatPlanPrice(target.amountCents)}
        </span>{" "}
        <span className="text-muted-foreground">
          to the account that paid ({target.accountId})
          {needsApproval
            ? ". Above R1 000 returned on this payment: another staff member must approve it."
            : "."}
          {dashboard
            ? " Admins only: use this only for a refund already made by hand in the Ozow dashboard (before refunds through Ozow, or while they are unavailable)."
            : " The server sends it to Ozow; Ozow pays it to the account or card the payment came from."}
        </span>
      </p>
      <ReasonCodeField
        renewal={target.renewal === true}
        firstPurchase={target.lineId === null && room?.firstPurchaseAskUntil != null}
        value={reasonCode}
        onChange={setReasonCode}
      />
      {room ? (
        <RefundAmountFields
          room={room}
          reasonCode={reasonCode}
          fullCents={target.amountCents}
          amount={amountText}
          onAmount={setAmountText}
        />
      ) : null}
      {dashboard ? (
        <label className="block text-sm">
          <span className="font-medium">Ozow refund id</span>
          <input
            name="ozowRefundId"
            required
            maxLength={36}
            autoComplete="off"
            spellCheck={false}
            pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
            className="mt-1 block w-full rounded-md border bg-background p-2 font-mono"
            placeholder="The refund's id in the Ozow dashboard"
          />
        </label>
      ) : null}
      <ReasonField />
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <SubmitButton busy={busy}>
          {dashboard ? "Record dashboard refund" : "Refund through Ozow"}
        </SubmitButton>
        <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Approves an Ozow refund that waits for a second staff member. */
export function OzowApproveButton({
  requestId,
  amountCents,
  disabled,
  onOutcome,
}: {
  requestId: string;
  amountCents: number;
  disabled: boolean;
  /** The list shows the outcome on the payment's row: the refresh removes
   * this button. */
  onOutcome: (outcome: ActionOutcome | null) => void;
}) {
  const { run, busy } = useOzowRefundAction(onOutcome);
  return (
    <Button
      size="sm"
      className="h-10"
      disabled={disabled || busy}
      onClick={() => {
        if (
          window.confirm(
            `Approve this refund of ${formatPlanPrice(amountCents)}? It is sent to Ozow now.`
          )
        )
          void run({ action: "refund.approve", requestId }, refundOutcome);
      }}
    >
      Approve and send to Ozow
    </Button>
  );
}

function RecordLine({ record }: { record: OzowRefundRow }) {
  const bad = record.status === "failed" || record.status === "returned";
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span>
        {record.channel === "api" ? "Ozow refund" : "Ozow dashboard refund"}{" "}
        {formatPlanPrice(record.amount_cents)}
        {record.line_id ? " (one slot)" : ""}
      </span>
      <Badge variant={bad ? "destructive" : record.status === "applied" ? "default" : "secondary"}>
        {OZOW_REFUND_STATUS_WORDS[record.status]}
      </Badge>
      <span className="text-xs text-muted-foreground">
        {REFUND_REASON_LABELS[record.reason_code]} · {date.format(new Date(record.requested_at))}
        {record.failure_reason
          ? ` · ${FAILURE_WORDS[record.failure_reason] ?? record.failure_reason}`
          : ""}
        {record.ozow_refund_id ? ` · Ozow ${record.ozow_refund_id}` : ""}
      </span>
    </li>
  );
}

/** A payment's Ozow refunds, on its row in the payments list. */
export function OzowRefundRecords({ records }: { records: OzowRefundRow[] }) {
  if (records.length === 0) return null;
  return (
    <ul
      className="w-full space-y-1 border-t pt-2 text-sm"
      aria-label="Ozow refunds of this payment"
    >
      {records.map((record) => (
        <RecordLine key={record.id} record={record} />
      ))}
    </ul>
  );
}

/** A refund through Ozow that never reached Ozow: approved and never sent,
 * or a lost send that Ozow, read a day later, does not have. The database
 * decides; this only offers the button. */
function closable(record: OzowRefundRow) {
  if (record.channel !== "api" || record.requested_by_me) return false;
  if (record.status === "approved") return record.send_attempts === 0;
  return (
    record.status === "sent" &&
    record.ozow_refund_id === null &&
    record.ozow_missing_at !== null &&
    record.sent_at !== null &&
    Date.parse(record.ozow_missing_at) - Date.parse(record.sent_at) >= 86_400_000
  );
}

function OzowCloseButton({
  record,
  onOutcome,
}: {
  record: OzowRefundRow;
  onOutcome: (outcome: ActionOutcome | null) => void;
}) {
  const { run, busy } = useOzowRefundAction(onOutcome);
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-10"
      disabled={busy}
      onClick={() => {
        if (
          !window.confirm(
            "Close this refund? Only do this after checking the Ozow dashboard: Ozow has no refund for it. The payment can then be refunded again."
          )
        )
          return;
        const reason = askReason();
        if (reason)
          void run({ action: "refund.close", requestId: record.id, reason }, () => ({
            tone: "success",
            text: "Closed. Nothing was refunded; the payment can be refunded again.",
          }));
      }}
    >
      Close: never reached Ozow
    </Button>
  );
}

/** The id of a payment's row in the payments list, for links to it. */
export const paymentRowId = (paymentId: string) => `payment-${paymentId}`;

/** Ozow refunds that need staff: failed, came back, or stuck for a day. */
export function OzowRefundAttention({
  records,
  listedPayments = [],
}: {
  records: OzowRefundRow[];
  /** The payments listed on this page: their refunds link to them. */
  listedPayments?: string[];
}) {
  // The outcome of closing a refund, by refund. A closed refund leaves the
  // list on refresh: its outcome stays on screen, above the list.
  const [outcomes, setOutcomes] = useState<
    Record<string, { paymentId: string; outcome: ActionOutcome }>
  >({});
  const setOutcome = (record: OzowRefundRow, outcome: ActionOutcome | null) =>
    setOutcomes(({ [record.id]: _previous, ...others }) =>
      outcome ? { ...others, [record.id]: { paymentId: record.payment_id, outcome } } : others
    );
  const gone = Object.entries(outcomes).filter(([id]) => !records.some((r) => r.id === id));
  const goneMessages = gone.map(([id, { paymentId, outcome }]) => (
    <ActionMessage
      key={id}
      message={{ ...outcome, text: `Payment ${paymentId}: ${outcome.text}` }}
    />
  ));
  const ref = useRef<HTMLDivElement>(null);
  // Next.js gives up on a link's #refunds while the loading screen shows, so
  // the list brings itself into view once, when it first appears.
  useEffect(() => {
    if (window.location.hash === "#refunds") ref.current?.scrollIntoView();
  }, []);
  if (records.length === 0) return gone.length > 0 ? <div>{goneMessages}</div> : null;
  return (
    <div ref={ref} id="refunds" className="scroll-mt-20">
      <AdminCard
        title={`Refunds that need staff (${records.length})`}
        description="Ozow did not pay these refunds, the money came back, or Ozow has not answered for a day. Nothing was changed on the payment. Check the refund float and the payment in the Ozow dashboard, then refund again if the money is still owed."
      >
        {goneMessages}
        <ul className="space-y-2 text-sm">
          {records.map((record) => (
            <li key={record.id} className="space-y-1 rounded-lg border p-3">
              <span className="block text-xs text-muted-foreground">
                Payment{" "}
                {listedPayments.includes(record.payment_id) ? (
                  <a href={`#${paymentRowId(record.payment_id)}`} className="underline">
                    {record.payment_id}
                  </a>
                ) : (
                  record.payment_id
                )}
              </span>
              <ul>
                <RecordLine record={record} />
              </ul>
              {closable(record) ? (
                <OzowCloseButton
                  record={record}
                  onOutcome={(outcome) => setOutcome(record, outcome)}
                />
              ) : null}
              <ActionMessage message={outcomes[record.id]?.outcome ?? null} />
            </li>
          ))}
        </ul>
      </AdminCard>
    </div>
  );
}
