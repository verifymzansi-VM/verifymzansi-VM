import { readFoundationServerSession } from "@/lib/foundation/server-session";
import {
  readClosureCredit,
  readStaffErasure,
  type ClosureCredit,
  type StaffErasure,
} from "@/lib/foundation/account-closure";
import { formatSaLongDate, formatZARShort } from "@/lib/utils/format";
import { DeletionActions } from "./deletion-actions";

/** What an erasure waits for, in plain words (internal.account_erasure_hold). */
export const HOLD_WORDS: Record<string, string> = {
  legal_hold: "a legal hold",
  fraud_hold: "an open fraud hold",
  content_hold: "a staff content hold",
  report_open: "an open report about the person or their posts",
  staff_role: "a staff role on the account",
  request_rejected: "the rejected deletion request",
  payment_pending: "a payment still in progress",
  payment_unresolved: "a paid order still to be delivered",
  refund_open: "an open refund",
  credit_pending: "a closure credit decision",
  transfer_waiting: "a bank transfer waiting for confirmation",
  invoice_unpaid: "an unpaid invoice",
  commission_unpaid: "an unpaid partner commission",
  error: "an error (report it as an incident)",
};

/** The account's state in one line. */
export function erasureLine(erasure: StaffErasure): string {
  switch (erasure.status) {
    case "no_account":
      return "No account matches this request.";
    case "not_ordered":
      return "The account is open. Erase it once the identity is verified and the request approved.";
    case "erased":
    case "removed":
      return `Erased${erasure.erased_at ? ` on ${formatSaLongDate(erasure.erased_at)}` : ""}.`;
    case "held":
      return `Closed${erasure.closed_at ? ` on ${formatSaLongDate(erasure.closed_at)}` : ""}; the erasure waits for ${HOLD_WORDS[erasure.held_by ?? ""] ?? "a hold"}.`;
    default:
      return `Closed${erasure.closed_at ? ` on ${formatSaLongDate(erasure.closed_at)}` : ""}; erased on ${erasure.erase_after ? formatSaLongDate(erasure.erase_after) : "the day after 30 days"}.`;
  }
}

function PaidTime({ credit }: { credit: Extract<ClosureCredit, { closed: true }> }) {
  if (credit.lines.length === 0)
    return <p className="text-xs text-muted-foreground">No paid time was running at closure.</p>;
  return (
    <div className="space-y-1 text-xs">
      <p className="text-muted-foreground">
        Unused whole days count from the end of the notice (
        {formatSaLongDate(credit.notice_ends_on)}
        ).
      </p>
      <ul className="space-y-1">
        {credit.lines.map((line) => (
          <li key={line.line_id}>
            {line.plan ?? "Paid slot"}: ends {formatSaLongDate(line.ends_at)} · {line.unused_days}{" "}
            unused days × {formatZARShort(Math.round(line.daily_cents))} a day ={" "}
            {formatZARShort(line.credit_cents)}
            {line.fee_cents > 0 && ` · less ${formatZARShort(line.fee_cents)} fee`}
          </li>
        ))}
      </ul>
      <p className="font-medium">Suggested credit: {formatZARShort(credit.suggested_cents)}</p>
    </div>
  );
}

/**
 * The account behind a deletion request, and the staff steps (plan B3, item
 * 14): where the erasure stands, the paid time and credit (C3), and Erase
 * account for an emailed request (C1). Each read stands alone; one that
 * fails is said, never shown as nothing due.
 */
export async function DeletionCard({
  requestId,
  revision,
  canErase,
}: {
  requestId: string;
  revision: number;
  /** A verified request in progress. */
  canErase: boolean;
}) {
  const { api } = await readFoundationServerSession();
  const [erasure, credit] = await Promise.allSettled([
    readStaffErasure(api, requestId),
    readClosureCredit(api, requestId),
  ]);
  const state = erasure.status === "fulfilled" ? erasure.value : null;
  const paid = credit.status === "fulfilled" ? credit.value : undefined;
  const closed = paid && paid.closed ? paid : null;
  return (
    <div className="mt-3 space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <p>{state ? erasureLine(state) : "Where the account stands could not be loaded."}</p>
      {closed && !closed.erased_at && (
        <div className="space-y-2">
          <p className="font-medium">Paid time</p>
          <PaidTime credit={closed} />
          {closed.decision ? (
            <p className="text-xs">
              {closed.decision.decision === "credited"
                ? "Credit recorded."
                : `No credit due: ${closed.decision.reason}`}
            </p>
          ) : (
            closed.credit_required && (
              <p className="text-xs font-medium text-destructive">
                The erasure waits until the credit is recorded or no credit is due.
              </p>
            )
          )}
        </div>
      )}
      {paid === null && (
        <p className="text-xs text-muted-foreground">
          An administrator records the closure credit (Payments &amp; refunds).
        </p>
      )}
      {paid === undefined && (
        <p className="text-xs text-muted-foreground">The paid time could not be loaded.</p>
      )}
      <DeletionActions
        requestId={requestId}
        revision={revision}
        canErase={canErase && state?.status === "not_ordered"}
        canDecide={Boolean(closed && !closed.erased_at)}
        refunds={
          closed
            ? closed.refunds
                .filter((r) => !["declined", "failed", "returned"].includes(r.status))
                .map((r) => ({ id: r.id, amountCents: r.amount_cents, status: r.status }))
            : []
        }
        decidedRefundId={closed?.decision?.refund_id ?? null}
        suggestedCents={closed?.suggested_cents ?? 0}
      />
    </div>
  );
}
