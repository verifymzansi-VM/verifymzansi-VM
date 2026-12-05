import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { createFoundationServiceApi, type FoundationServiceApi } from "./service-api";
import {
  cancelOzowPaymentRequest,
  createOzowHostedPayment,
  getOzowPaymentRequestStatus,
  isMockOzowEnabled,
  listOzowPaymentTransactions,
  MOCK_OZOW_REQUEST_PREFIX,
  type NormalizedOzowWebhook,
} from "../payments/ozow";
import {
  confirmationRefusalCode,
  isRetryableConfirmationRefusal,
  validateOzowConfirmation,
} from "../payments/confirmation";
import { createLogger } from "../utils/logger";
import { recordPaymentProblem, type PaymentProblemSource } from "./payment-problems";
import { PRODUCTION_CHECKOUT_ORIGIN, testCopyCheckout } from "../payments/checkout-origins";
import type { PaymentRecordShape } from "../payments/types";
import { hasDatabaseReason } from "./error-reasons";
import { BILLING_EMAIL, RENEWAL_WINDOW_DAYS } from "../billing/slot-checkout";

type BillingRpcName =
  | "get_my_billing"
  | "get_my_payment"
  | "get_checkout_payment"
  | "claim_checkout_request"
  | "complete_checkout_request"
  | "claim_payment_reconciliation"
  | "list_reconcilable_payments"
  | "finish_unpaid_checkout"
  | "expire_stale_checkouts"
  | "manage_plan_member"
  | "apply_provider_event"
  | "start_slot_checkout"
  | "start_slot_renewal_checkout"
  | "get_my_slots_v2"
  | "start_package_checkout"
  | "get_my_slot_package"
  | "get_my_package_add_offer"
  | "start_package_add_checkout"
  | "get_my_package_options"
  | "start_package_renewal_checkout"
  | "cancel_my_package_renewal";
type BillingRpc = {
  rpc: (
    name: BillingRpcName,
    args?: Record<string, unknown>
  ) => PromiseLike<{
    data: unknown;
    error: { code?: string; details?: string | null; message?: string } | null;
  }>;
};
const log = createLogger("FoundationPayments");
// The transport is deliberately limited to this closed command set. Callers
// still construct an authenticated or service-role client, never an admin table client.
const billingRpc = (api: FoundationAuthenticatedApi | FoundationServiceApi) =>
  api as unknown as BillingRpc;

const instant = z.string().pipe(z.iso.datetime({ offset: true }));
const cents = z
  .string()
  .regex(/^[0-9]{1,12}$/)
  .refine((value) => Number.isSafeInteger(Number(value)));
export const foundationPaymentSchema = z.strictObject({
  id: z.uuid(),
  owner_id: z.uuid(),
  product_kind: z.enum(["plan", "addon"]),
  product_id: z.uuid(),
  target_post_id: z.uuid().nullable(),
  amount_cents: cents,
  currency: z.literal("ZAR"),
  status: z.enum([
    "pending",
    "complete",
    "failed",
    "cancelled",
    "expired",
    "refunded",
    "chargeback",
  ]),
  fulfillment_status: z.enum(["unfulfilled", "fulfilled", "needs_reconciliation", "reversed"]),
  merchant_reference: z.string().min(1).max(100),
  provider_request_id: z.string().min(1).max(100).nullable(),
  provider_transaction_id: z.string().min(1).max(100).nullable(),
  checkout_url: z.string().url().nullable(),
  checkout_expires_at: instant.nullable(),
  created_at: instant,
  label: z.string().max(200).nullable(),
});
export type FoundationPayment = z.infer<typeof foundationPaymentSchema>;
const billingSchema = z.strictObject({
  payments: z.array(foundationPaymentSchema).max(100),
  invoices: z
    .array(
      z.strictObject({
        id: z.uuid(),
        payment_id: z.uuid(),
        invoice_number: z.string().min(1).max(100),
        total_cents: cents,
        amount_ex_vat_cents: cents,
        vat_cents: cents,
        description: z.string().max(500),
        issued_at: instant,
        payment_status: foundationPaymentSchema.shape.status,
      })
    )
    .max(100),
  entitlements: z
    .array(
      z.strictObject({
        id: z.uuid(),
        area: z.enum(["market", "business", "tourism_events"]).nullable(),
        source: z.enum([
          "retail_paid",
          "intro_trial",
          "sponsorship",
          "contract",
          "staff_grant",
          "free_credit",
        ]),
        status: z.literal("active"),
        slot_capacity: z.number().int().positive(),
        max_photos: z.number().int().positive(),
        max_videos: z.number().int().nonnegative(),
        // Optional: paid add-ons were removed (item 37) and the database no
        // longer sends it. Keep it optional: the reviewed rollback of
        // 20261125044115_retire_paid_addons.sql puts it back and relies on this
        // reader accepting both shapes.
        addon_capabilities: z
          .array(z.enum(["boost", "featured", "urgent"]))
          .max(3)
          .optional(),
        starts_at: instant,
        ends_at: instant,
        used: z.number().int().nonnegative(),
      })
    )
    .max(1000),
});
export type FoundationBilling = z.infer<typeof billingSchema>;

export class FoundationBillingError extends Error {
  override name = "FoundationBillingError";
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 503,
    message = "Billing could not be completed",
    readonly code?: string
  ) {
    super(message);
  }
}
/** The restored checkout page's reply for a plan that already has an open
 * Ozow request (src/app/billing/checkout/checkout-confirm.tsx): continue it,
 * check its status, or cancel it. The same shape as the retired route's. */
export interface FoundationPendingPayment {
  id: string;
  checkoutUrl: string | null;
  statusUrl: string;
  canCancel: boolean;
  /** What the unpaid order is for, when it holds Individual slots: its number
   * of slots and its total, which may differ from what the page now shows. */
  slots?: number;
  amountCents?: number;
  /** The unpaid order renews slots (one order per term can be open). */
  renewal?: boolean;
  /** The unpaid order is a Multi-listing package (one can be open). */
  package?: boolean;
}
export class FoundationPendingPaymentError extends FoundationBillingError {
  override name = "FoundationPendingPaymentError";

  constructor(readonly pendingPayment: FoundationPendingPayment) {
    super(
      409,
      "You already have a pending payment for this area. Continue the payment or cancel it before choosing another plan.",
      "PENDING_PAYMENT_EXISTS"
    );
  }
}
/** A database command's refusal or outage (`command` below). */
class FoundationBillingCommandError extends FoundationBillingError {
  override name = "FoundationBillingCommandError";
}
/** The slot checkout's refusals (api.start_slot_checkout) in the member's
 * words, with a code the checkout page can act on. Nothing was charged. */
const SLOT_CHECKOUT_REFUSALS: Readonly<
  Record<string, readonly [status: 400 | 403 | 409, message: string, code: string]>
> = {
  PT412: [
    403,
    "Your ID review must be accepted before you buy a slot, so you never pay for days you cannot use.",
    "ID_REVIEW_REQUIRED",
  ],
  PT413: [
    400,
    "This total is more than Ozow accepts in one payment. Get an invoice instead and pay it by bank transfer.",
    "INVOICE_REQUIRED",
  ],
  PT428: [409, "The price changed. Check the total and try again.", "PRICE_CHANGED"],
  PT429: [
    409,
    "You have reached the most Individual slots you can hold at once, counting payments still open. Finish or cancel an open payment, or wait until a slot ends.",
    "SLOT_LIMIT_REACHED",
  ],
};
/** The renewal checkout's refusals (api.start_slot_renewal_checkout). */
const RENEWAL_CHECKOUT_REFUSALS: Readonly<
  Record<string, readonly [status: 400 | 403 | 404 | 409, message: string, code: string]>
> = {
  ...SLOT_CHECKOUT_REFUSALS,
  PT412: [403, "Your ID review must be accepted before you renew a slot.", "ID_REVIEW_REQUIRED"],
  PT404: [
    404,
    "This slot cannot be renewed: it has ended or is not yours. Buy a new slot instead.",
    "SLOT_UNAVAILABLE",
  ],
  PT413: [
    400,
    "This total is more than Ozow accepts in one payment. Renew fewer slots now and the rest in a second payment.",
    "ONLINE_LIMIT_EXCEEDED",
  ],
  PT429: [
    409,
    "You can renew only as many slots ahead as your slot limit allows. Let a slot end before renewing another.",
    "RENEWAL_LIMIT_REACHED",
  ],
};
/** The package checkout's refusals (api.start_package_checkout). */
const PACKAGE_CHECKOUT_REFUSALS: Readonly<
  Record<string, readonly [status: 400 | 403 | 409, message: string, code: string]>
> = {
  PT403: [403, "Multi-listing packages are not on sale yet.", "PACKAGES_NOT_ON_SALE"],
  PT412: [
    403,
    "Your ID review must be accepted before you buy a package, so you never pay for days you cannot use.",
    "ID_REVIEW_REQUIRED",
  ],
  PT413: [
    400,
    "Packages of more than 100 slots, or above what Ozow accepts in one payment, are paid by invoice. Email billing@verifymzansi.com to ask for one.",
    "INVOICE_REQUIRED",
  ],
  PT428: [409, "The price changed. Check the total and try again.", "PRICE_CHANGED"],
  PT409: [
    409,
    "This account already has a Multi-listing package. Its slots are on My slots.",
    "PACKAGE_ACTIVE",
  ],
};
/** The add checkout's refusals (api.start_package_add_checkout, P4b). */
const PACKAGE_ADD_CHECKOUT_REFUSALS: Readonly<
  Record<string, readonly [status: 400 | 403 | 409, message: string, code: string]>
> = {
  PT403: [403, "Multi-listing packages are not on sale yet.", "PACKAGES_NOT_ON_SALE"],
  PT412: [
    403,
    "Your ID review must be accepted before you add slots, so you never pay for days you cannot use.",
    "ID_REVIEW_REQUIRED",
  ],
  PT413: [
    400,
    "More than 100 slots in all, or above what Ozow accepts in one payment, is paid by invoice. Ask for an invoice instead.",
    "INVOICE_REQUIRED",
  ],
  PT428: [409, "The price changed. Check the total and try again.", "PRICE_CHANGED"],
};
/** The package the slots were for has ended (P4b). */
const PACKAGE_ENDED = [
  409,
  "Your package has ended, so slots cannot be added to it. Its slots are on My slots.",
  "PACKAGE_ENDED",
] as const;
/** Fewer than 7 whole days of the package are left (P4b). */
const PACKAGE_ADD_TOO_LATE = [
  409,
  "Slots can be added while 7 or more days of your package are left.",
  "PACKAGE_ADD_TOO_LATE",
] as const;
/** An add's price holds 30 minutes before it is sent to Ozow (P4b). */
const PACKAGE_ADD_PRICE_EXPIRED = [
  409,
  "The price of these slots was held for 30 minutes. Check the total and pay again.",
  "PRICE_CHANGED",
] as const;
/** A package invoice of the account is unpaid (update 20261119025106). */
const PACKAGE_INVOICE_UNPAID = [
  409,
  `Your package invoice is not paid yet. Pay it from Invoices, or email ${BILLING_EMAIL} to cancel it first.`,
  "PACKAGE_INVOICE_UNPAID",
] as const;
/** A package payment, transfer or invoice of the account is being recorded at
 * this moment (update 20261119151152): nothing changed, the member retries. */
const PACKAGE_BUSY = [
  409,
  "Your package is being updated. Try again in a moment.",
  "PACKAGE_BUSY",
] as const;
/** While a package runs, Individual slots are not bought or renewed (E3). */
const PACKAGE_ACTIVE = [
  409,
  "While your Multi-listing package runs, new posts use its slots: Individual slots cannot be bought or renewed until its last 7 days.",
  "PACKAGE_ACTIVE",
] as const;
const RENEWAL_NOT_OPEN = [
  409,
  `A slot can be renewed from ${RENEWAL_WINDOW_DAYS} days before it ends.`,
  "RENEWAL_NOT_OPEN",
] as const;
/** A status check that found something staff must look at. `reason` is a
 * reason code for the logs and the status-check job's report; members only
 * ever see the message. */
export class FoundationPaymentCheckError extends FoundationBillingError {
  override name = "FoundationPaymentCheckError";
  constructor(
    readonly reason: string,
    message: string
  ) {
    super(503, message);
  }
}
/** A package renewal (B4) is open from 14 days before the term ends, once. */
const PACKAGE_RENEWAL_CLOSED = [
  409,
  "A package can be renewed from 14 days before it ends, once. Check My slots.",
  "PACKAGE_RENEWAL_CLOSED",
] as const;
/** The renewal checkout's refusals (api.start_package_renewal_checkout, B4). */
const PACKAGE_RENEWAL_REFUSALS: Readonly<
  Record<string, readonly [status: 400 | 403 | 409, message: string, code: string]>
> = {
  PT403: [403, "Multi-listing packages are not on sale.", "PACKAGES_NOT_ON_SALE"],
  PT412: [403, "Your ID review must be accepted before you renew.", "ID_REVIEW_REQUIRED"],
  PT413: [
    400,
    `Renewals of more than 100 slots, or above what Ozow accepts in one payment, are not paid online. Email ${BILLING_EMAIL}.`,
    "INVOICE_REQUIRED",
  ],
  PT428: [409, "The price changed. Check the total and try again.", "PRICE_CHANGED"],
};
/** A renewal's refusal in the member's words (B4); null when it is not one. */
function packageRenewalRefusal(error: { code?: string; details?: string | null }) {
  if (error.code === "PT409") {
    if (hasDatabaseReason(error, "package_renewal_closed")) return PACKAGE_RENEWAL_CLOSED;
    if (hasDatabaseReason(error, "package_invoice_unpaid")) return PACKAGE_INVOICE_UNPAID;
    if (hasDatabaseReason(error, "package_add_price_expired")) return PACKAGE_ADD_PRICE_EXPIRED;
    if (hasDatabaseReason(error, "package_order_open"))
      return [
        409,
        "Another package order is open at Ozow. Finish or cancel it first, then renew.",
        "PACKAGE_ORDER_OPEN",
      ] as const;
    return null;
  }
  if (error.code === "22023" && hasDatabaseReason(error, "package_keep_invalid"))
    return [
      400,
      "Keep only posts in this package, at most one for each slot.",
      "KEEP_INVALID",
    ] as const;
  return PACKAGE_RENEWAL_REFUSALS[error.code ?? ""] ?? null;
}
/** A package team change's refusal in the member's words (B4). */
function packageTeamRefusal(error: { code?: string; details?: string | null }) {
  if (error.code === "PT409" && hasDatabaseReason(error, "package_team_full"))
    return [409, "A package team has at most 10 members.", "PACKAGE_TEAM_FULL"] as const;
  if (error.code === "22023" && hasDatabaseReason(error, "package_member_unavailable"))
    return [
      400,
      "No VerifyMzansi account can join with this email. Ask the person to sign up first.",
      "MEMBER_UNAVAILABLE",
    ] as const;
  if (error.code === "PT409" && hasDatabaseReason(error, "package_invite_unavailable"))
    return [409, "This invitation is no longer waiting.", "INVITE_UNAVAILABLE"] as const;
  return null;
}
/** An add's refusal in the member's words (P4b); null when it is not one. */
function packageAddRefusal(error: { code?: string; details?: string | null }) {
  if (error.code === "PT409") {
    if (hasDatabaseReason(error, "package_ended")) return PACKAGE_ENDED;
    if (hasDatabaseReason(error, "package_add_too_late")) return PACKAGE_ADD_TOO_LATE;
    if (hasDatabaseReason(error, "package_add_price_expired")) return PACKAGE_ADD_PRICE_EXPIRED;
    if (hasDatabaseReason(error, "package_invoice_unpaid")) return PACKAGE_INVOICE_UNPAID;
    return null;
  }
  return PACKAGE_ADD_CHECKOUT_REFUSALS[error.code ?? ""] ?? null;
}
// Paid add-ons are not sold (removed from the website, item 37). The database
// can still hold add-on products until its add-on commands are retired, so a
// payment for one never reaches the provider.
const addonNotSold = () =>
  new FoundationBillingError(
    403,
    "Paid add-ons are not sold. You have not been charged.",
    "addon_not_sold"
  );
async function command(
  api: FoundationAuthenticatedApi | FoundationServiceApi,
  name: BillingRpcName,
  args: Record<string, unknown> = {}
) {
  const { data, error } = await billingRpc(api).rpc(name, args);
  const refusal = !error
    ? null
    : (name === "start_slot_checkout" || name === "start_slot_renewal_checkout") &&
        error.code === "PT409" &&
        hasDatabaseReason(error, "package_active")
      ? PACKAGE_ACTIVE
      : name === "start_slot_checkout"
        ? SLOT_CHECKOUT_REFUSALS[error.code ?? ""]
        : name === "start_slot_renewal_checkout"
          ? error.code === "PT409" && hasDatabaseReason(error, "renewal_not_open")
            ? RENEWAL_NOT_OPEN
            : RENEWAL_CHECKOUT_REFUSALS[error.code ?? ""]
          : name === "start_package_checkout"
            ? error.code === "PT409" && hasDatabaseReason(error, "package_invoice_unpaid")
              ? PACKAGE_INVOICE_UNPAID
              : error.code === "PT409" && !hasDatabaseReason(error, "package_active")
                ? null
                : PACKAGE_CHECKOUT_REFUSALS[error.code ?? ""]
            : name === "start_package_add_checkout"
              ? packageAddRefusal(error)
              : name === "start_package_renewal_checkout"
                ? packageRenewalRefusal(error)
                : name === "manage_plan_member"
                  ? packageTeamRefusal(error)
                  : name === "cancel_my_package_renewal" &&
                      error.code === "PT409" &&
                      hasDatabaseReason(error, "package_renewal_not_waiting")
                    ? ([
                        409,
                        "No renewal of this package is waiting to start.",
                        "RENEWAL_NOT_WAITING",
                      ] as const)
                    : // A package checkout is not sent to Ozow beside a package or an
                      // unpaid package invoice (update 20261119151152), nor an add
                      // whose package ended, has fewer than 7 days left or whose
                      // price is older than 30 minutes (P4b): the checkout's words.
                      name === "claim_checkout_request" && error.code === "PT409"
                      ? hasDatabaseReason(error, "package_invoice_unpaid")
                        ? PACKAGE_INVOICE_UNPAID
                        : hasDatabaseReason(error, "package_active")
                          ? PACKAGE_CHECKOUT_REFUSALS.PT409
                          : hasDatabaseReason(error, "package_busy")
                            ? PACKAGE_BUSY
                            : hasDatabaseReason(error, "package_renewal_closed")
                              ? PACKAGE_RENEWAL_CLOSED
                              : (packageAddRefusal(error) ?? null)
                      : null;
  if (refusal) throw new FoundationBillingCommandError(...refusal);
  if (error)
    throw new FoundationBillingCommandError(
      error.code === "42501" || error.code === "PT403"
        ? 403
        : error.code === "22023"
          ? 400
          : ["PT409", "23505"].includes(error.code ?? "")
            ? 409
            : 503
    );
  return data;
}
export async function readFoundationBilling(
  api: FoundationAuthenticatedApi
): Promise<FoundationBilling> {
  return billingSchema.parse(await command(api, "get_my_billing"));
}
const slotPostSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["listing", "business", "event"]),
  area: z.enum(["market", "business", "tourism_events"]),
  title: z.string().max(200).nullable(),
  status: z.enum([
    "draft",
    "pending_moderation",
    "live",
    "paused",
    "rejected",
    "expired",
    "sold",
    "archived",
  ]),
  deletes_at: instant.nullable(),
});
const mySlotsSchema = z.strictObject({
  slots: z
    .array(
      z.strictObject({
        id: z.uuid(),
        source: z.enum([
          "retail_paid",
          "intro_trial",
          "sponsorship",
          "contract",
          "staff_grant",
          "free_credit",
        ]),
        individual: z.boolean(),
        label: z.string().max(200).nullable(),
        area: z.enum(["market", "business", "tourism_events"]).nullable(),
        starts_at: instant,
        ends_at: instant,
        // upcoming: a renewal waiting to start while its slot has no current period.
        state: z.enum(["active", "ended", "upcoming"]),
        places: z.number().int().positive(),
        sponsor: z.string().max(200).nullable(),
        // Renewing (P3): whether it can be renewed now, from when, the end of
        // its renewed periods and the renewals waiting to start.
        renewable: z.boolean(),
        renew_opens_at: instant.nullable(),
        renewed_until: instant.nullable(),
        renewals: z
          .array(z.strictObject({ id: z.uuid(), starts_at: instant, ends_at: instant }))
          .max(200),
        posts: z.array(slotPostSchema).max(1000),
      })
    )
    .max(200),
  individual: z.strictObject({
    verified: z.boolean(),
    held: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    renewed_ahead: z.number().int().nonnegative(),
    limit: z.number().int().min(4).max(25),
    limit_ends_at: instant.nullable(),
  }),
});
export type FoundationMySlots = z.infer<typeof mySlotsSchema>;
/** Every slot the member holds (and ended ones for 3 days), with the posts in
 * them, whether each can be renewed, and their Individual slot count and
 * limit (api.get_my_slots_v2, 20261114093742_renew_slots_early.sql). */
export async function readFoundationMySlots(
  api: FoundationAuthenticatedApi
): Promise<FoundationMySlots> {
  return mySlotsSchema.parse(await command(api, "get_my_slots_v2"));
}
export async function readFoundationPayment(
  api: FoundationAuthenticatedApi,
  paymentId: string
): Promise<FoundationPayment | null> {
  const data = await command(api, "get_my_payment", { p_payment_id: z.uuid().parse(paymentId) });
  return data === null ? null : foundationPaymentSchema.parse(data);
}
/** Server-side read by payment id or Ozow merchant reference; not owner-scoped,
 * so a caller acting for a member must check `owner_id` itself. */
export async function readFoundationServicePayment(
  service: FoundationServiceApi,
  selector: { id?: string; reference?: string }
) {
  const data = await command(service, "get_checkout_payment", {
    p_payment_id: selector.id ?? null,
    p_merchant_reference: selector.reference ?? null,
  });
  return data === null ? null : foundationPaymentSchema.parse(data);
}

/** Test copy addresses (src/lib/payments/checkout-origins.ts), only while the
 * provider really is the mock, so a test address never reaches Ozow. Null with
 * production settings, which leaves both checks below exactly as before. */
function testCheckout() {
  const copy = testCopyCheckout();
  return copy && isMockOzowEnabled() ? copy : null;
}
function isTestCopyMockPayment(url: URL) {
  const copy = testCheckout();
  return copy !== null && !url.username && !url.password && url.origin === copy.mockPaymentOrigin;
}

function checkoutRedirect(value: string) {
  const url = new URL(value);
  if (
    (url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !["ozow.com", "pay.ozow.com", "secure.ozow.com", "one.ozow.com", "stagingone.ozow.com"].some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
      )) &&
    !isTestCopyMockPayment(url)
  )
    throw new FoundationBillingError(503, "The payment provider returned an invalid checkout URL");
  return url.href;
}
const quoteSchema = z.object({
  payment_id: z.uuid(),
  merchant_reference: z.string().min(1),
  amount_cents: cents,
  currency: z.literal("ZAR"),
  status: z.literal("pending"),
  // The slot checkout says how many slots the payment holds (a package up
  // to 250 in one line).
  slots: z.number().int().min(1).max(250).optional(),
  // ...and whether they are renewals (also for an earlier order it returns).
  renewal: z.boolean().optional(),
  // ...and the package checkout that it is a package.
  package: z.boolean().optional(),
});
const claimSchema = foundationPaymentSchema.extend({
  claim_token: z.uuid().nullable(),
  idempotency_key: z.uuid(),
  correlation_id: z.uuid(),
});

/** One order of Individual slots: the plan (30, 90 or 180 days), how many
 * slots, the total the member was shown and their cooling-off consent. */
export interface FoundationSlotOrder {
  planId: string;
  slots: number;
  expectedTotalCents: number;
  coolingOffConsent: boolean;
}
const slotOrderSchema = z.strictObject({
  planId: z.uuid(),
  slots: z.number().int().min(1).max(25),
  expectedTotalCents: z.number().int().positive().max(100_000_000),
  coolingOffConsent: z.literal(true),
});

/** SQL owns the price (slot price x slots), the consent record, the ID review,
 * the online payment limit (the most Ozow accepts in one payment) and the
 * person's slot limit; a total other than the
 * one shown is refused, so the price shown is the price charged. */
export async function startFoundationSlotCheckout(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  order: FoundationSlotOrder,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const app = checkoutApp(appUrl);
  const value = slotOrderSchema.parse(order);
  const quote = quoteSchema.parse(
    await command(api, "start_slot_checkout", {
      p_plan_id: value.planId,
      p_slots: value.slots,
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: value.coolingOffConsent,
    })
  );
  return openFoundationCheckout(quote, ownerId, app, service);
}

/** Renewing slots early ("Renew all" included): the slots, the term, the
 * total shown and the renewal's own cooling-off consent. */
export interface FoundationSlotRenewal {
  planId: string;
  entitlementIds: string[];
  expectedTotalCents: number;
  coolingOffConsent: boolean;
}
const slotRenewalSchema = z.strictObject({
  planId: z.uuid(),
  entitlementIds: z
    .array(z.uuid())
    .min(1)
    .max(25)
    .refine((ids) => new Set(ids).size === ids.length),
  expectedTotalCents: z.number().int().positive().max(100_000_000),
  coolingOffConsent: z.literal(true),
});

/** SQL owns which slots may be renewed (the member's own, still running, from
 * 14 days before they end), the price, the consent record, the ID review, the
 * online payment limit and the person's limit; each renewal starts when its
 * slot's current days end. */
export async function startFoundationSlotRenewalCheckout(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  order: FoundationSlotRenewal,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const app = checkoutApp(appUrl);
  const value = slotRenewalSchema.parse(order);
  const quote = quoteSchema.parse(
    await command(api, "start_slot_renewal_checkout", {
      p_entitlement_ids: value.entitlementIds,
      p_plan_id: value.planId,
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: value.coolingOffConsent,
    })
  );
  return openFoundationCheckout(quote, ownerId, app, service);
}

/** One Multi-listing package (P4a): the term (30, 90 or 180 days), the
 * typed number of slots, the total the member was shown and their consent. */
export interface FoundationPackageOrder {
  planId: string;
  slots: number;
  expectedTotalCents: number;
  coolingOffConsent: boolean;
}
const packageOrderSchema = z.strictObject({
  planId: z.uuid(),
  slots: z.number().int().min(5).max(100),
  expectedTotalCents: z.number().int().positive().max(1_000_000),
  coolingOffConsent: z.literal(true),
});

/** SQL owns the sales switch, the price (R100 per slot per 30 days), the
 * consent record, the ID review, the 5 to 100 slots online, the online payment
 * limit (internal.online_payment_max_cents) and one package per account; a total other than the one shown is refused. */
export async function startFoundationPackageCheckout(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  order: FoundationPackageOrder,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const app = checkoutApp(appUrl);
  const value = packageOrderSchema.parse(order);
  const quote = quoteSchema.parse(
    await command(api, "start_package_checkout", {
      p_plan_id: value.planId,
      p_slots: value.slots,
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: value.coolingOffConsent,
    })
  );
  return openFoundationCheckout(quote, ownerId, app, service);
}

const packagePostSchema = slotPostSchema.extend({ moving: z.boolean() });
const mySlotPackageSchema = z.strictObject({
  verified: z.boolean(),
  on_sale: z.boolean(),
  can_buy: z.boolean(),
  individual_blocked_until: instant.nullable(),
  package: z
    .strictObject({
      id: z.uuid(),
      term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
      slots_bought: z.number().int().min(5).max(250),
      state: z.enum(["active", "ended"]),
      places: z.number().int().min(0).max(1000),
      starts_at: instant,
      ends_at: instant,
      new_posts_limit: z.number().int().min(0).max(10000),
      new_posts_started: z.number().int().min(0),
      grants: z.array(z.uuid()).max(1000),
      posts: z.array(packagePostSchema).max(1000),
    })
    .nullable(),
});
export type FoundationMySlotPackage = z.infer<typeof mySlotPackageSchema>;
/** The member's Multi-listing package, whether they could buy one and until
 * when their Individual slots stay closed (api.get_my_slot_package,
 * 20261114154823_slot_packages.sql). */
export async function readFoundationMySlotPackage(
  api: FoundationAuthenticatedApi
): Promise<FoundationMySlotPackage> {
  return mySlotPackageSchema.parse(await command(api, "get_my_slot_package"));
}

const packageAddRequestSchema = z.strictObject({
  request_id: z.uuid(),
  status: z.enum(["requested", "awaiting_approval", "issued", "declined", "withdrawn"]),
  term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
  slots: z.number().int().min(1).max(250),
  unit_price_cents: z.number().int().positive().max(1_000_000),
  total_cents: z.number().int().positive().max(15_000_000),
  requested_at: instant,
  invoice_number: z
    .string()
    .regex(/^VM-\d{4}-\d{6}$/)
    .nullable(),
  closed_at: instant.nullable(),
  kind: z.literal("add"),
  days_left: z.number().int().min(10).max(179),
  invoiced_days: z.number().int().min(10).max(179).nullable(),
  days_left_now: z.number().int().min(0).max(180).nullable(),
  package_ends_at: instant.nullable(),
});
const packageAddOfferSchema = z.strictObject({
  on_sale: z.boolean(),
  verified: z.boolean(),
  online_limit_cents: cents,
  package: z
    .strictObject({
      id: z.uuid(),
      term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
      places: z.number().int().min(0).max(1000),
      ends_at: instant,
      days_left: z.number().int().min(0).max(180),
      // Null while the package's term is not sold.
      unit_price_cents: cents.nullable(),
      max_slots: z.number().int().min(0).max(250),
      max_online_slots: z.number().int().min(0).max(100),
      online_open: z.boolean(),
      invoice_open: z.boolean(),
      invoice_unpaid: z.boolean(),
      request: packageAddRequestSchema.nullable(),
      adds: z
        .array(
          z.strictObject({
            payment_id: z.uuid(),
            slots: z.number().int().min(1).max(250),
            paid_at: instant,
          })
        )
        .max(20),
    })
    .nullable(),
});
export type FoundationPackageAddOffer = z.infer<typeof packageAddOfferSchema>;
/** The member's running package as "Add slots" shows it (P4b,
 * api.get_my_package_add_offer): its slots, end, whole days left, the price of
 * one added slot for them, the most that can still be added, which ways are
 * open and the slots already added. The database prices and checks again. */
export async function readFoundationPackageAddOffer(
  api: FoundationAuthenticatedApi
): Promise<FoundationPackageAddOffer> {
  return packageAddOfferSchema.parse(await command(api, "get_my_package_add_offer"));
}

/** Slots added to the member's running package, paid online (P4b). */
export interface FoundationPackageAddOrder {
  packageId: string;
  slots: number;
  expectedTotalCents: number;
  coolingOffConsent: boolean;
}
const packageAddOrderSchema = z.strictObject({
  packageId: z.uuid(),
  slots: z.number().int().min(1).max(100),
  expectedTotalCents: z.number().int().positive().max(1_000_000),
  coolingOffConsent: z.literal(true),
});

/** SQL owns the sales switch, the price for the days left, the consent record,
 * the ID review, the 7-day rule, 100 slots in all online, the online payment
 * limit and the package itself; a total other than the one shown is refused. */
export async function startFoundationPackageAddCheckout(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  order: FoundationPackageAddOrder,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const app = checkoutApp(appUrl);
  const value = packageAddOrderSchema.parse(order);
  const quote = quoteSchema.parse(
    await command(api, "start_package_add_checkout", {
      p_package_id: value.packageId,
      p_slots: value.slots,
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: value.coolingOffConsent,
    })
  );
  return openFoundationCheckout(quote, ownerId, app, service);
}

const packageOptionsSchema = z.strictObject({
  package: z
    .strictObject({
      id: z.uuid(),
      term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
      places: z.number().int().min(0).max(1000),
      ends_at: instant,
      // The grant to name when adding or removing a team member.
      team_entitlement_id: z.uuid(),
      team_max: z.literal(10),
      team: z
        .array(
          z.strictObject({
            member_id: z.uuid(),
            name: z.string().max(120),
            email: z.string().max(254),
            added_at: instant,
          })
        )
        .max(10),
      // Invitations not answered yet; they count toward team_max.
      invited: z
        .array(
          z.strictObject({ member_id: z.uuid(), email: z.string().max(254), invited_at: instant })
        )
        .max(10),
      renew_from: instant,
      renew_open: z.boolean(),
      // Null while the package's term is not sold.
      renewal_unit_price_cents: cents.nullable(),
      online_limit_cents: cents,
      renewal: z
        .strictObject({
          slots: z.number().int().min(1).max(250),
          starts_at: instant,
          ends_at: instant,
          cancel_requested_at: instant.nullable(),
        })
        .nullable(),
    })
    .nullable(),
  member_of: z
    .array(
      z.strictObject({
        package_id: z.uuid(),
        owner_name: z.string().max(120),
        ends_at: instant,
      })
    )
    .max(50),
  // Package teams that invited the member and wait for an answer.
  invites: z
    .array(
      z.strictObject({ package_id: z.uuid(), owner_name: z.string().max(120), ends_at: instant })
    )
    .max(50),
});
export type FoundationPackageOptions = z.infer<typeof packageOptionsSchema>;
/** The package card's team and renewal (B4, api.get_my_package_options): the
 * member's running package, its team (at most 10), whether and from when it
 * can be renewed, the price per slot and the renewal bought; and the packages
 * the member posts in as part of a team. */
export async function readFoundationPackageOptions(
  api: FoundationAuthenticatedApi
): Promise<FoundationPackageOptions> {
  return packageOptionsSchema.parse(await command(api, "get_my_package_options"));
}

/** The next term of the member's running package, paid online (B4). */
export interface FoundationPackageRenewalOrder {
  packageId: string;
  slots: number;
  keepPostIds: string[];
  expectedTotalCents: number;
  consent: boolean;
}
const packageRenewalOrderSchema = z.strictObject({
  packageId: z.uuid(),
  slots: z.number().int().min(5).max(100),
  keepPostIds: z
    .array(z.uuid())
    .max(250)
    .refine((ids) => new Set(ids).size === ids.length),
  expectedTotalCents: z.number().int().positive().max(1_000_000),
  consent: z.literal(true),
});

/** SQL owns the sales switch, the 14-day window and the one renewal per term,
 * the price (the term's price per slot), the consent record, the ID review,
 * 100 slots online, the online payment limit and the posts to keep; a total
 * other than the one shown is refused. The new term starts when the current
 * one ends. */
export async function startFoundationPackageRenewalCheckout(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  order: FoundationPackageRenewalOrder,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const app = checkoutApp(appUrl);
  const value = packageRenewalOrderSchema.parse(order);
  const quote = quoteSchema.parse(
    await command(api, "start_package_renewal_checkout", {
      p_package_id: value.packageId,
      p_slots: value.slots,
      p_keep_post_ids: value.keepPostIds,
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: value.consent,
    })
  );
  return openFoundationCheckout(quote, ownerId, app, service);
}

/** The owner asks to cancel a renewal that has not started (B4); staff refund
 * it in full. */
export async function cancelFoundationPackageRenewal(
  api: FoundationAuthenticatedApi,
  packageId: string
) {
  z.uuid().parse(packageId);
  return z
    .strictObject({ success: z.literal(true) })
    .parse(await command(api, "cancel_my_package_renewal", { p_package_id: packageId }));
}

function checkoutApp(appUrl: string) {
  const app = new URL(appUrl);
  if (
    (app.origin !== PRODUCTION_CHECKOUT_ORIGIN && app.origin !== testCheckout()?.appOrigin) ||
    app.username ||
    app.password
  )
    throw new FoundationBillingError(503);
  return app;
}

/** A customer invoice's "Pay now" payment (api.start_invoice_payment, see
 * ./customer-invoices.ts): its Ozow request is opened exactly as a checkout's.
 * While its Ozow page is still open the member continues there. */
export async function openFoundationInvoiceCheckout(
  quote: unknown,
  ownerId: string,
  appUrl: string,
  service: FoundationServiceApi,
  returnPath?: typeof INVOICE_LINK_PATH
) {
  return openFoundationCheckout(quoteSchema.parse(quote), ownerId, checkoutApp(appUrl), service, {
    continueOpen: true,
    returnPath,
  });
}

/** The invoice payment link page (./customer-invoices.ts): its payer is not
 * signed in, so Ozow sends them back there instead of to the billing pages. */
export const INVOICE_LINK_PATH = "/pay-invoice";

/** Leases the quoted payment, then reuses its Ozow request or creates one. */
async function openFoundationCheckout(
  quote: z.infer<typeof quoteSchema>,
  ownerId: string,
  app: URL,
  service: FoundationServiceApi,
  {
    continueOpen = false,
    returnPath,
  }: { continueOpen?: boolean; returnPath?: typeof INVOICE_LINK_PATH } = {}
) {
  const pay = claimSchema.parse(
    await command(service, "claim_checkout_request", {
      p_payment_id: quote.payment_id,
      p_owner_id: ownerId,
    })
  );
  if (
    pay.owner_id !== ownerId ||
    pay.id !== quote.payment_id ||
    pay.amount_cents !== quote.amount_cents
  )
    throw new FoundationBillingError(503);
  // Whatever the quote was for, an add-on payment never reaches the provider
  // (nor gets a stored checkout address back). Logged so staff can see one
  // was attempted; nothing was charged, so it is not a payment problem.
  if (pay.product_kind === "addon") {
    log.warn("Add-on payment refused before the provider", { paymentId: pay.id });
    throw addonNotSold();
  }
  if (pay.checkout_url) {
    const checkoutUrl = checkoutRedirect(pay.checkout_url);
    if (continueOpen) {
      if (pay.checkout_expires_at && Date.parse(pay.checkout_expires_at) > Date.now())
        return { paymentId: pay.id, checkoutUrl };
      throw new FoundationBillingError(
        409,
        "Your last payment is still being checked. Try again in a few minutes.",
        "PAYMENT_BEING_CHECKED"
      );
    }
    // A plan's open request goes back to the member as the restored page's
    // choice (continue, check or cancel), never as a silent redirect.
    if (pay.product_kind === "plan" && pay.provider_request_id)
      throw new FoundationPendingPaymentError({
        id: pay.id,
        // Ozow's page for it is gone once its window has passed.
        checkoutUrl:
          pay.checkout_expires_at && Date.parse(pay.checkout_expires_at) > Date.now()
            ? checkoutUrl
            : null,
        statusUrl: `${app.origin}/billing/success?payment=${pay.id}`,
        canCancel: canAskProvider(pay.provider_request_id),
        ...(quote.slots !== undefined && {
          slots: quote.slots,
          amountCents: Number(pay.amount_cents),
        }),
        ...(quote.renewal === true && { renewal: true }),
        ...(quote.package === true && { package: true }),
      });
    return { paymentId: pay.id, checkoutUrl };
  }
  if (!pay.claim_token || !pay.checkout_expires_at) throw new FoundationBillingError(503);
  const provider = await createOzowHostedPayment({
    paymentId: pay.id,
    merchantReference: pay.merchant_reference,
    amountCents: Number(pay.amount_cents),
    // The payment link's payer comes back to a page that needs no sign-in and
    // names no payment (the token never goes to Ozow).
    returnUrl: returnPath
      ? `${app.origin}${returnPath}?ozow=back`
      : `${app.origin}/billing/success?payment=${pay.id}`,
    cancelUrl: returnPath
      ? `${app.origin}${returnPath}?ozow=cancelled`
      : `${app.origin}/billing/cancel?payment=${pay.id}`,
    idempotencyKey: pay.idempotency_key,
    correlationId: pay.correlation_id,
    expireAt: pay.checkout_expires_at,
  });
  const checkoutUrl = checkoutRedirect(provider.redirectUrl);
  const attached = await command(service, "complete_checkout_request", {
    p_payment_id: pay.id,
    p_owner_id: ownerId,
    p_claim_token: pay.claim_token,
    p_request_id: provider.providerPaymentId,
    p_checkout_url: checkoutUrl,
  });
  if (attached !== true) throw new FoundationBillingError(503);
  return { paymentId: pay.id, checkoutUrl };
}

function confirmationShape(pay: FoundationPayment): PaymentRecordShape {
  return {
    id: pay.id,
    user_id: pay.owner_id,
    area: "MZANSI_MARKET",
    amount_cents: Number(pay.amount_cents),
    status: pay.status,
    provider: "ozow",
    provider_payment_id: pay.provider_request_id,
    provider_reference: pay.merchant_reference,
    created_at: pay.created_at,
    provider_data: pay.provider_transaction_id
      ? { transaction_id: pay.provider_transaction_id }
      : null,
  };
}
/**
 * The repeat-notice key (private.provider_events, unique per provider): the
 * transaction, its status as Ozow reported it, and the signed evidence. A thin
 * notice repeats the same bytes while the looked-up status moves on (Pending,
 * then Successful, Refunded or Error), so the bytes alone would drop the later
 * status as a repeat. An identical repeat still has the same key. A later
 * status reaches the database and is recorded there; it does not reverse a
 * completed payment (a later status is recorded as late_status_ignored; Ozow
 * keeps a refunded payment "Complete", and refunds are followed through their
 * own records, ./ozow-refunds.ts).
 */
export function providerEventKey(payload: NormalizedOzowWebhook, evidence: string): string {
  const evidenceHash = createHash("sha256").update(evidence).digest("hex");
  return createHash("sha256")
    .update(
      JSON.stringify([
        "ozow-provider-event:v2",
        payload.transactionId ?? "",
        payload.status?.toLowerCase() ?? "",
        evidenceHash,
      ])
    )
    .digest("hex");
}

async function applyTransaction(
  service: FoundationServiceApi,
  pay: FoundationPayment,
  payload: NormalizedOzowWebhook,
  evidence: string
) {
  if (validateOzowConfirmation(confirmationShape(pay), payload))
    throw new FoundationBillingError(400, "Payment confirmation did not match its stored quote");
  const status = payload.status?.toLowerCase();
  const reported = status === "successful" ? "complete" : status === "error" ? "error" : "pending";
  return command(service, "apply_provider_event", {
    p_event: {
      payload_sha256: providerEventKey(payload, evidence),
      merchant_reference: pay.merchant_reference,
      provider_request_id: pay.provider_request_id,
      provider_transaction_id: payload.transactionId,
      status: reported,
      amount_cents: Number(pay.amount_cents),
      currency: pay.currency,
    },
  });
}

/** Settlement outcomes that need a person, as payment problem reasons.
 * Refunds are not watched here: Ozow keeps a refunded payment "Complete", so a
 * payment status never reports one. Refunds are followed through their own
 * records (./ozow-refunds.ts: Ozow's refund notices and the daily check of
 * Ozow's refund list, which alerts staff to a refund with no record). */
const SETTLEMENT_PROBLEMS: ReadonlySet<string> = new Set([
  "unknown_reference",
  "request_mismatch",
  "amount_mismatch",
  "missing_transaction",
  "conflicting_transaction",
  "transaction_reused",
  "complete_unfulfillable_target",
]);
function settlementProblem(outcome: unknown) {
  if (typeof outcome !== "string") return null;
  return SETTLEMENT_PROBLEMS.has(outcome) ? outcome : null;
}
/** Records what the database reported, when it needs a person; the
 * settlement itself is already committed. */
async function recordSettlement(
  service: FoundationServiceApi,
  pay: FoundationPayment,
  outcome: unknown,
  reportedStatus: string | null,
  source: PaymentProblemSource,
  transaction: string | null
) {
  const recorded = (outcome as { outcome?: unknown } | null)?.outcome;
  const reason = settlementProblem(recorded);
  if (reason)
    await recordPaymentProblem(service, {
      paymentId: pay.id,
      reason,
      source,
      reportedStatus,
      transaction,
    });
}

/**
 * A correctly signed notice that can never be applied: logged and kept as a
 * payment problem with the payment number and a reason code (no personal
 * data), and acknowledged, so the sender does not retry it for a day and
 * switch the notice address off. The 10-minute status check still settles a
 * real payment from Ozow's own records.
 */
async function refuseOzowNotice(
  service: FoundationServiceApi,
  reason: string,
  paymentId: string | null,
  payload: NormalizedOzowWebhook
) {
  await recordPaymentProblem(service, {
    paymentId,
    reason,
    source: "notice",
    reportedStatus: payload.status,
    transaction: payload.transactionId,
  });
  return { success: true, rejected: reason };
}

/** Only call after verifying the raw Svix signature (including thin-event lookup).
 * Throws only for failures worth retrying (database or settings); a notice that
 * can never apply is refused with a reason (refuseOzowNotice). */
export async function applyFoundationOzowNotification(
  payload: NormalizedOzowWebhook,
  rawBody: string,
  service = createFoundationServiceApi()
) {
  const pay = payload.merchantReference
    ? await readFoundationServicePayment(service, { reference: payload.merchantReference })
    : null;
  if (!pay) return refuseOzowNotice(service, "unknown_payment", null, payload);
  const refusal = validateOzowConfirmation(confirmationShape(pay), payload);
  if (refusal) {
    if (isRetryableConfirmationRefusal(refusal)) {
      log.warn("Ozow notice deferred", {
        paymentId: pay.id,
        reason: confirmationRefusalCode(refusal),
      });
      throw new FoundationBillingError(503, "Payment confirmation cannot be checked yet");
    }
    return refuseOzowNotice(service, confirmationRefusalCode(refusal), pay.id, payload);
  }
  const outcome = await applyTransaction(service, pay, payload, rawBody);
  await recordSettlement(service, pay, outcome, payload.status, "notice", payload.transactionId);
  return { success: true, result: outcome };
}

/** Mock checkouts exist only in test copies and never at Ozow. Production
 * never enables mock Ozow and never stores a mock request id. */
const isMockCheckout = (requestId: string) =>
  isMockOzowEnabled() || requestId.startsWith(MOCK_OZOW_REQUEST_PREFIX);

/** Whether reconciliation may ask a provider about a stored request. Without
 * the test copy (production): only real requests, never in mock mode, exactly
 * as before. In the test copy (mock mode only): only its own mock requests,
 * which its loopback stand-in answers (ozow.ts); never a real request id. */
const canAskProvider = (requestId: string) =>
  testCheckout() !== null
    ? requestId.startsWith(MOCK_OZOW_REQUEST_PREFIX)
    : !isMockCheckout(requestId);

/** `cancelling`: the member's own Cancel (cancelFoundationPendingPayment) just
 * closed the request at Ozow, so a request that reads Cancelled is recorded as
 * the member's cancellation. Otherwise it is recorded as expired, which still
 * lets a verified late success deliver what was paid for. */
export async function reconcileFoundationPayment(
  paymentId: string,
  service = createFoundationServiceApi(),
  { cancelling = false }: { cancelling?: boolean } = {}
) {
  // No provider to ask in mock mode (except the test copy's stand-in): leave
  // the stored state as it is.
  if (isMockOzowEnabled() && testCheckout() === null)
    return { checked: false, pendingTransaction: false };
  const raw = await command(service, "claim_payment_reconciliation", { p_payment_id: paymentId });
  if (raw === null) return { checked: false, pendingTransaction: false };
  const pay = foundationPaymentSchema.parse(raw);
  if (!pay.provider_request_id || !canAskProvider(pay.provider_request_id))
    return { checked: false, pendingTransaction: false };
  const transactions = await listOzowPaymentTransactions(pay.provider_request_id, pay.created_at);
  for (const transaction of transactions) {
    const refusal = validateOzowConfirmation(confirmationShape(pay), transaction);
    if (refusal) {
      const reason = confirmationRefusalCode(refusal);
      await recordPaymentProblem(service, {
        paymentId: pay.id,
        reason,
        source: "status_check",
        reportedStatus: transaction.status,
        transaction: transaction.transactionId,
      });
      throw new FoundationPaymentCheckError(
        reason,
        "Payment reconciliation did not match its stored quote"
      );
    }
  }
  const successful = transactions.filter(
    (transaction) => transaction.status?.toLowerCase() === "successful"
  );
  if (successful.length > 1) {
    // Paid twice on one request: nothing is settled automatically.
    await recordPaymentProblem(service, {
      paymentId: pay.id,
      reason: "multiple_settlements",
      source: "status_check",
      reportedStatus: "successful",
      // The set of successful transactions: a further one alerts again.
      transaction: successful
        .map((entry) => entry.transactionId ?? "")
        .sort()
        .join(","),
    });
    throw new FoundationPaymentCheckError(
      "multiple_settlements",
      "Multiple payment settlements require reconciliation"
    );
  }
  if (successful.length === 1) {
    const outcome = await applyTransaction(
      service,
      pay,
      successful[0],
      `reconciliation:${JSON.stringify(successful[0])}`
    );
    await recordSettlement(
      service,
      pay,
      outcome,
      successful[0].status,
      "status_check",
      successful[0].transactionId
    );
    return { checked: true, pendingTransaction: false, settled: true };
  }
  // Only Successful and Error are final; any other status (Pending,
  // Incomplete, or one this code does not know) is still being decided.
  const pending = transactions.some(
    (transaction) => !["successful", "error"].includes(transaction.status?.toLowerCase() ?? "")
  );
  if (pending || pay.status !== "pending") return { checked: true, pendingTransaction: pending };
  // While the request is open the member can still pay on it, so a declined
  // attempt alone closes nothing here (its notice records it, as before).
  const request = await getOzowPaymentRequestStatus(pay.provider_request_id);
  if (request === "Created") return { checked: true, pendingTransaction: false };
  // The request is closed (expired, or cancelled at Ozow or by the member): no
  // attempt can succeed any more. A declined or cancelled bank attempt (Ozow
  // status Error) records the payment as not paid, exactly as its notice
  // would, so the member no longer waits on "Payment pending".
  const declined = transactions.find(
    (transaction) => transaction.status?.toLowerCase() === "error"
  );
  if (declined) {
    const recorded = await applyTransaction(
      service,
      pay,
      declined,
      `reconciliation:${JSON.stringify(declined)}`
    );
    return {
      checked: true,
      pendingTransaction: false,
      closed: (recorded as { outcome?: unknown } | null)?.outcome === "not_paid",
    };
  }
  const finished = await command(service, "finish_unpaid_checkout", {
    p_payment_id: pay.id,
    p_status: request === "Cancelled" && cancelling ? "cancelled" : "expired",
  });
  return { checked: true, pendingTransaction: false, closed: finished === true };
}

export async function cancelFoundationPendingPayment(
  api: FoundationAuthenticatedApi,
  paymentId: string,
  service = createFoundationServiceApi()
) {
  const pay = await readFoundationPayment(api, paymentId);
  if (!pay) throw new FoundationBillingError(404, "Payment not found");
  if (pay.status !== "pending" || !pay.provider_request_id)
    throw new FoundationBillingError(
      409,
      "Check this payment's status before starting another checkout"
    );
  // A mock checkout has no provider evidence to close it with: refuse, except
  // in the private test copy, whose stand-in answers for its own mock requests.
  if (!canAskProvider(pay.provider_request_id)) throw new FoundationBillingError(409);
  await cancelOzowPaymentRequest(pay.provider_request_id);
  // A simultaneous settlement must win. The private row CAS and the provider
  // evidence both have to agree before the pending checkout is closed.
  const result = await reconcileFoundationPayment(pay.id, service, { cancelling: true });
  if (!result.checked || result.pendingTransaction || result.settled)
    throw new FoundationBillingError(409, "The bank transaction is still being checked");
  // The status check itself closed it from the provider's answer.
  if (result.closed) return { success: true };
  if (
    (await command(service, "finish_unpaid_checkout", {
      p_payment_id: pay.id,
      p_status: "cancelled",
    })) !== true
  )
    throw new FoundationBillingError(409, "The payment status changed; check it again");
  return { success: true };
}

/** Closes pending payments that never got an Ozow request (a failed first
 * call) after an hour, so the member's next checkout starts a new payment.
 * Safe to repeat; payments with a request are left to the status check. */
async function expireStaleCheckouts(service: FoundationServiceApi) {
  return z
    .number()
    .int()
    .nonnegative()
    .parse(await command(service, "expire_stale_checkouts", { p_limit: 100 }));
}

/** A log-safe reason code for a failed status check or sweep: a payment
 * problem's own reason, or the kind of outage. Never the error text. */
export function paymentCheckFailureReason(error: unknown): string {
  if (error instanceof FoundationPaymentCheckError) return error.reason;
  if (error instanceof FoundationBillingCommandError)
    return error.status === 503 ? "database_unavailable" : "database_refused";
  if (error instanceof FoundationBillingError)
    return error.status >= 500 ? "billing_unavailable" : "billing_refused";
  if (error instanceof z.ZodError) return "invalid_record";
  const name = error instanceof Error ? error.name : "";
  if (name === "OzowProviderError") return "provider_unavailable";
  if (name === "OzowAuthenticationError") return "provider_sign_in_failed";
  if (name === "OzowConfigurationError") return "provider_settings";
  if (error instanceof TypeError) return "network_error";
  return "unexpected_error";
}

export interface PaymentCheckFailure {
  /** Null for the sweep of payments that never got a request. */
  paymentId: string | null;
  reason: string;
}

/** The status-check job: the sweep, then up to 20 payments. Every failure is
 * logged with its payment number and reason and listed in `errors`; one
 * payment's failure never stops the others. */
export async function runFoundationPaymentReconciliation(service = createFoundationServiceApi()) {
  let expired = 0;
  let failures = 0;
  const errors: PaymentCheckFailure[] = [];
  const failed = (paymentId: string | null, error: unknown) => {
    failures++;
    const reason = paymentCheckFailureReason(error);
    errors.push({ paymentId, reason });
    log.error("Payment status check failed", { paymentId, reason });
  };
  try {
    expired = await expireStaleCheckouts(service);
  } catch (error) {
    // Counted as a failure; the status checks below still run.
    failed(null, error);
  }
  const payments = z
    .array(foundationPaymentSchema)
    .max(50)
    .parse(await command(service, "list_reconcilable_payments", { p_limit: 20 }));
  let checked = 0;
  let cursor = 0;
  const concurrency = Math.min(4, payments.length);
  const outcomes: Array<
    { ok: true; checked: boolean } | { ok: false; paymentId: string; error: unknown }
  > = new Array(payments.length);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < payments.length) {
        const index = cursor++;
        const pay = payments[index]!;
        try {
          outcomes[index] = {
            ok: true,
            checked: (await reconcileFoundationPayment(pay.id, service)).checked,
          };
        } catch (error) {
          outcomes[index] = { ok: false, paymentId: pay.id, error };
        }
      }
    })
  );
  for (const outcome of outcomes) {
    if (outcome.ok) {
      if (outcome.checked) checked++;
    } else {
      failed(outcome.paymentId, outcome.error);
    }
  }
  return { checked, failures, expired, errors };
}

export async function manageFoundationPlanMember(api: FoundationAuthenticatedApi, input: unknown) {
  // The owner adds or removes by email; an invited member answers, or a
  // member leaves, naming the package (B4).
  const value = z
    .union([
      z.strictObject({
        entitlementId: z.uuid(),
        action: z.enum(["add", "remove"]),
        email: z.email().max(254),
      }),
      z.strictObject({ packageId: z.uuid(), action: z.enum(["accept", "decline", "leave"]) }),
    ])
    .parse(input);
  return command(api, "manage_plan_member", {
    p_entitlement_id: "packageId" in value ? value.packageId : value.entitlementId,
    p_action: value.action,
    p_email: "email" in value ? value.email : "",
  });
}
