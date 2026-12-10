import { NextResponse } from "next/server";
import { hasInternalJobsAccess } from "@/lib/utils/api-security-headers";
import {
  paymentCheckFailureReason,
  runFoundationPaymentReconciliation,
} from "@/lib/foundation/billing-runtime";
import { runOzowRefundJobs } from "@/lib/foundation/ozow-refunds";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { recordScheduledJobRun } from "@/lib/foundation/scheduled-job-runs";
import { sendQueuedEmailsSoon } from "@/lib/foundation/send-queued-emails";
import {
  createOzowRefundClient,
  ozowApiRefundsEnabled,
  ozowRefundKeyConfigured,
} from "@/lib/payments/ozow-refunds";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("OzowReconciliation");

/** Refunds through Ozow (null while the refund key is not set): approved
 * refunds whose own send did not happen and unknown sends due a retry with the
 * same Idempotency-Key (only while switched on), and refunds without a final
 * answer read back from Ozow (also while switched off). Never throws: a failure is logged and counted. */
async function runRefundJobs() {
  // Reading refunds back needs only the refund key; sending needs the switch.
  if (!ozowRefundKeyConfigured()) return null;
  try {
    return await runOzowRefundJobs(
      createFoundationServiceApi(),
      createOzowRefundClient(),
      undefined,
      ozowApiRefundsEnabled()
    );
  } catch (error) {
    log.error("Ozow refund jobs failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { attempted: 0, checked: 0, failures: 1 };
  }
}

export async function POST(request: Request) {
  if (!hasInternalJobsAccess(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let result: Awaited<ReturnType<typeof runFoundationPaymentReconciliation>>;
  try {
    // Per-payment failures are logged with their payment number and reason
    // and listed in `errors` (payment numbers and reason codes only).
    result = await runFoundationPaymentReconciliation();
  } catch (error) {
    log.error("Payment status job failed", { reason: paymentCheckFailureReason(error) });
    // Refunds still go out and are still followed when the payment check fails.
    await runRefundJobs();
    return NextResponse.json({ error: "Payment reconciliation unavailable" }, { status: 503 });
  }
  // Only a run in which every payment check succeeded counts as a run on the
  // staff operations page (20261120163500_staff_operations_health.sql).
  if (!result.failures) await recordScheduledJobRun(createFoundationServiceApi(), "payment_checks");
  const refunds = await runRefundJobs();
  // Refund job failures are reported on their own (logged, and counted in
  // refundJobs): they never fail the payment check or its heartbeat. Refunds
  // without an answer are read again on the next run and in the daily check.
  if (refunds?.failures) log.error("Ozow refund jobs had failures", { failures: refunds.failures });
  // While API refunds are off the answer is exactly as before.
  const response = NextResponse.json(refunds ? { ...result, refundJobs: refunds } : result, {
    status: result.failures ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
  // A payment checked with the provider may have queued emails: send them now.
  return result.checked ? sendQueuedEmailsSoon(response) : response;
}
