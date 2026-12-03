import "server-only";
import {
  readFoundationServerSession,
  FoundationServerSessionError,
} from "@/lib/foundation/server-session";
import {
  paymentCheckFailureReason,
  readFoundationPayment,
  readFoundationServicePayment,
  reconcileFoundationPayment,
} from "@/lib/foundation/billing-runtime";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { toFoundationPaymentStatusView, type PaymentStatusView } from "@/lib/payments/status-view";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("PaymentStatus");

const PAYMENT_ID = /^[a-f0-9-]{36}$/i;
/** The merchant reference as the database generates it: a uuid without dashes. */
const MERCHANT_REFERENCE = /^[a-f0-9]{32}$/i;

/**
 * The signed-in member's payment status for a provider return page.
 *
 * `merchantReference` is Ozow's `TransactionReference`. Ozow's cancel return
 * does not carry our `payment` query, so the payment is found by its reference,
 * accepted only when the member owns it, and (while still pending) checked with
 * Ozow once, as the payment-status route does. Ozow's own query fields
 * (Status, Hash) are never trusted here.
 */
export async function resolveCurrentUserPaymentStatus(
  paymentId?: string,
  merchantReference?: string
): Promise<PaymentStatusView> {
  const byId = typeof paymentId === "string" && PAYMENT_ID.test(paymentId);
  const byReference =
    !byId && typeof merchantReference === "string" && MERCHANT_REFERENCE.test(merchantReference);
  if (!byId && !byReference) return "missing";
  try {
    const current = await readFoundationServerSession();
    let id = paymentId as string;
    if (byReference) {
      const service = createFoundationServiceApi();
      const found = await readFoundationServicePayment(service, {
        reference: merchantReference,
      });
      if (!found || found.owner_id !== current.user.id) return "missing";
      id = found.id;
      if (found.status === "pending" && found.provider_request_id) {
        try {
          await reconcileFoundationPayment(found.id, service);
        } catch (error) {
          // Keep the stored state during a provider outage or a refused check.
          log.warn("Payment status check on return failed", {
            paymentId: found.id,
            reason: paymentCheckFailureReason(error),
          });
        }
      }
    }
    const payment = await readFoundationPayment(current.api, id);
    return toFoundationPaymentStatusView(payment);
  } catch (error) {
    return error instanceof FoundationServerSessionError && error.status === 401
      ? "missing"
      : "pending";
  }
}
