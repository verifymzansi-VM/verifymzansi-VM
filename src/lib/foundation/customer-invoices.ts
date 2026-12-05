import "server-only";

import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import {
  hasDatabaseMessage,
  lookupDatabaseReason,
  type FoundationErrorReason,
} from "./error-reasons";
import { hashFoundationInviteToken, staffReason } from "./organisations";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";
import type { FoundationRefusal } from "./owner-route";
import { createFoundationServiceApi } from "./service-api";
import {
  FoundationBillingError,
  INVOICE_LINK_PATH,
  openFoundationInvoiceCheckout,
} from "./billing-runtime";
import { BILLING_EMAIL } from "../billing/slot-checkout";

/**
 * Customer invoices (roadmap P2b, update 20261114041000): staff issue an
 * invoice for a customer's Individual slots; the customer adds billing details,
 * ticks the cooling-off box and pays it with Ozow ("Pay now"). The database
 * owns the number, price, owner, status and every rule; these adapters only
 * check the shape of what it answers and put its refusals in plain words.
 */

/** VM-YYYY-NNNNNN, as the database writes it. */
const INVOICE_NUMBER_PATTERN = /^VM-\d{4}-\d{6}$/;
const invoiceNumber = z.string().regex(INVOICE_NUMBER_PATTERN);
const instant = z.iso.datetime({ offset: true });
// An invoice total: Individual slots up to R50 000, a Multi-listing package up to
// 250 slots for 180 days (R150 000, update 20261119025106), and a sponsor
// organisation invoice up to R250 000 (update 20261203200027).
const cents = z.number().int().positive().max(15_000_000);
const invoiceTotalCents = z.number().int().positive().max(25_000_000);
const paymentStatus = z.enum([
  "pending",
  "complete",
  "failed",
  "cancelled",
  "expired",
  "refunded",
  "chargeback",
]);
const CUSTOMER_INVOICE_CONSENT_VERSION = "invoice-cooling-off-v1";

export const customerInvoiceSchema = z.strictObject({
  invoice_id: z.uuid(),
  invoice_number: invoiceNumber,
  status: z.enum(["issued", "paid", "void"]),
  issued_at: instant,
  due_on: z.iso.date(),
  seller: z.strictObject({
    legal_name: z.string().min(1).max(120),
    registration_number: z.string().min(1).max(40),
    // The invoice says "not registered for VAT"; a VAT-registered seller needs
    // a reviewed change first, so anything else is not shown.
    vat_registered: z.literal(false),
  }),
  buyer: z
    .strictObject({
      name: z.string().min(2).max(160),
      address: z.string().min(5).max(300),
      registration_number: z.string().min(2).max(40).nullable(),
    })
    .nullable(),
  revision: z.number().int().positive(),
  term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
  // Individual slots 1 to 25; a package 5 to 250.
  slots: z.number().int().min(1).max(250),
  unit_price_cents: cents,
  total_cents: invoiceTotalCents,
  description: z.string().min(3).max(200),
  currency: z.literal("ZAR"),
  payment_reference: invoiceNumber,
  cooling_off_consent_at: instant.nullable(),
  cooling_off_consent_version: z.literal(CUSTOMER_INVOICE_CONSENT_VERSION).nullable(),
  consent: z.strictObject({
    version: z.literal(CUSTOMER_INVOICE_CONSENT_VERSION),
    wording: z.string().min(10).max(300),
  }),
  paid_at: instant.nullable(),
  payment_id: z.uuid().nullable(),
  payment_status: paymentStatus.nullable(),
  voided_at: instant.nullable(),
  /** A bank transfer to this invoice waits for a second staff member. */
  transfer_waiting: z.boolean(),
  /** Slots added to a running package (P4b, update 20261120045404): the whole
   * days they were invoiced for and the package's end (null once it has no
   * running slot), with which they end. Absent on every other invoice. */
  days_added: z.number().int().min(1).max(179).optional(),
  package_ends_at: instant.nullable().optional(),
  /** Sponsor organisation invoice metadata (update 20261203200027): present
   * whenever organisation_id is set on private.customer_invoices. */
  organisation_id: z.uuid().optional(),
  organisation_name: z.string().max(160).nullable().optional(),
  purchase_order: z.string().max(60).nullable().optional(),
  marked_paid_by: z.string().max(120).nullable().optional(),
  latest_attempt: z
    .strictObject({
      payment_id: z.uuid(),
      attempt: z.number().int().min(1).max(20),
      status: paymentStatus,
      checkout_open: z.boolean(),
    })
    .nullable(),
});
export type CustomerInvoice = z.infer<typeof customerInvoiceSchema>;

export const staffInvoiceSchema = customerInvoiceSchema.extend({
  // Null once the account was erased (the invoice is kept, unlinked).
  account_id: z.uuid().nullable(),
  customer_email: z.string().max(254).nullable(),
  customer_name: z.string().max(120).nullable(),
  issued_by_me: z.boolean(),
  issued_by_name: z.string().max(120).nullable(),
  issue_reason: z.string().min(5).max(500),
  void_reason: z.string().min(5).max(500).nullable(),
  attempts: z.number().int().min(0).max(20),
  /** Payments of this invoice besides the one that paid it (to refund). */
  extra_payments: z.array(z.uuid()).max(20),
});
export type StaffInvoice = z.infer<typeof staffInvoiceSchema>;

const myInvoiceItem = z.strictObject({
  invoice_number: invoiceNumber,
  status: z.enum(["issued", "paid", "void"]),
  issued_at: instant,
  due_on: z.iso.date(),
  description: z.string().min(3).max(200),
  total_cents: cents,
  paid_at: instant.nullable(),
  payment_status: paymentStatus.nullable(),
});

/** A refusal or outage of a customer invoice command, in the member's words. */
export class FoundationInvoiceError extends Error {
  override name = "FoundationInvoiceError";
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503,
    message: string,
    readonly code: string
  ) {
    super(message);
  }
}

const MEMBER_REFUSALS: ReadonlyMap<
  FoundationErrorReason,
  readonly [FoundationInvoiceError["status"], string]
> = new Map([
  ["invoice_unavailable", [404, "We could not find that invoice."]],
  ["invoice_paid", [409, "This invoice is already paid."]],
  [
    "invoice_void",
    [409, `This invoice was cancelled. Email ${BILLING_EMAIL} if you still need one.`],
  ],
  [
    "invoice_billing_invalid",
    [
      422,
      "Enter your business or full name (2 to 160 characters), your address (5 to 300 characters) and, if you have one, a registration number of letters and digits.",
    ],
  ],
  ["invoice_billing_required", [409, "Add your billing details before you pay."]],
  [
    "invoice_transfer_waiting",
    [409, "Your bank transfer to this invoice is being checked. You do not need to pay again."],
  ],
  ["invoice_revision_changed", [409, "This invoice changed. Reload the page and try again."]],
  [
    "invoice_consent_required",
    [422, "Tick the box to confirm that your slots start as soon as you pay."],
  ],
  ["invoice_amount_mismatch", [409, "The invoice total changed. Reload the page."]],
  [
    "online_payment_above_limit",
    [
      409,
      "This invoice is more than Ozow accepts in one payment. Pay it by bank transfer, using the bank details and reference on the invoice.",
    ],
  ],
  [
    "invoice_plan_unavailable",
    [409, `This invoice can no longer be paid online. Email ${BILLING_EMAIL} for a new one.`],
  ],
  [
    "invoice_buyer_unverified",
    [
      403,
      "Your ID review must be accepted before you pay, so you never pay for days you cannot use.",
    ],
  ],
  [
    "invoice_payment_checking",
    [409, "Your last payment of this invoice is still being checked. Try again in a few minutes."],
  ],
  [
    "invoice_checkout_open",
    [409, "You have another payment open for this slot term. Finish or cancel it, then try again."],
  ],
  [
    "invoice_attempts_exhausted",
    [429, `This invoice has had too many payment attempts. Email ${BILLING_EMAIL}.`],
  ],
  [
    "slot_limit_reached",
    [
      409,
      "Paying this invoice would give you more Individual slots than your limit, counting payments still open. Finish or cancel an open payment, or wait until a slot ends.",
    ],
  ],
  [
    "package_active",
    [
      409,
      "While your Multi-listing package runs, new posts use its slots: Individual slots cannot be bought until its last 7 days, and a second package cannot start.",
    ],
  ],
  // Multi-listing package invoices (update 20261119025106).
  ["packages_not_on_sale", [403, "Multi-listing packages are not on sale yet."]],
]);

export type RpcResult = PromiseLike<{
  data: unknown;
  error: { code?: string; message?: string; details?: string } | null;
}>;

/** How a member invoice command's refusals are worded: by database reason,
 * by error code (a refusal without a reason), and the outage message. */
export interface InvoiceMemberWording {
  reasons: ReadonlyMap<FoundationErrorReason, readonly [FoundationInvoiceError["status"], string]>;
  codes?: Readonly<Record<string, readonly [FoundationInvoiceError["status"], string]>>;
  unavailable: string;
}

const INVOICE_WORDING: InvoiceMemberWording = {
  reasons: MEMBER_REFUSALS,
  unavailable: "The invoice could not be loaded. Please try again in a few minutes.",
};

function settleMemberCommand<T>(result: RpcResult, schema: z.ZodType<T>): Promise<T> {
  return settleInvoiceMemberCommand(result, schema, INVOICE_WORDING);
}

/** Settles a member invoice command: its refusals in the member's words, its
 * answer checked against `schema` (also for package invoices). */
export async function settleInvoiceMemberCommand<T>(
  result: RpcResult,
  schema: z.ZodType<T>,
  wording: InvoiceMemberWording
): Promise<T> {
  const { data, error } = await result;
  if (error) {
    const refusal =
      lookupDatabaseReason(wording.reasons, error) ?? wording.codes?.[error.code ?? ""];
    if (refusal) throw new FoundationInvoiceError(refusal[0], refusal[1], "invoice_refused");
    if (
      hasDatabaseMessage(error, "liveSessionRequired") ||
      hasDatabaseMessage(error, "activeMemberRequired")
    )
      throw new FoundationInvoiceError(
        403,
        "Your account cannot use invoices right now. Sign in again or contact us.",
        "member_required"
      );
    throw new FoundationInvoiceError(
      error.code === "22023" ? 422 : 503,
      error.code === "22023" ? "Check the details and try again." : wording.unavailable,
      error.code === "22023" ? "invoice_invalid" : "invoice_unavailable"
    );
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new FoundationInvoiceError(503, wording.unavailable, "invoice_response_invalid");
  return parsed.data;
}

/** The member's invoices, newest first (up to 100). */
export async function readMyInvoices(api: FoundationAuthenticatedApi) {
  return (
    await settleMemberCommand(
      api.rpc("get_my_invoices", {}, { get: false }),
      z.strictObject({ items: z.array(myInvoiceItem).max(100) })
    )
  ).items;
}

/** A package invoice's description, as the database writes it
 * (internal.issue_package_customer_invoice, 20261119025106). */
export const PACKAGE_INVOICE_DESCRIPTION = /^Multi-listing package: /;

/** The numbers of the member's unpaid Individual slot invoices (not package
 * invoices), newest first: shown before they buy a package, since a bank
 * transfer to one still delivers its slots beside the package (D6). */
export async function readMyUnpaidIndividualInvoices(api: FoundationAuthenticatedApi) {
  return (await readMyInvoices(api))
    .filter(
      (item) => item.status === "issued" && !PACKAGE_INVOICE_DESCRIPTION.test(item.description)
    )
    .map((item) => item.invoice_number);
}

/** One of the member's invoices; null when it is not theirs (or no such number). */
export async function readMyInvoice(
  api: FoundationAuthenticatedApi,
  number: string
): Promise<CustomerInvoice | null> {
  const value = number.trim().toUpperCase();
  if (!INVOICE_NUMBER_PATTERN.test(value)) return null;
  try {
    return await settleMemberCommand(
      api.rpc("get_my_invoice", { p_invoice_number: value }, { get: false }),
      customerInvoiceSchema
    );
  } catch (error) {
    if (error instanceof FoundationInvoiceError && error.status === 404) return null;
    throw error;
  }
}

/**
 * When the latest bank transfer recorded to the member's own unpaid invoice
 * expired (nobody confirmed it within 14 days), or null. The invoice can then
 * be paid again (20261118044440_bank_transfer_expiry.sql); against a database
 * without that update, null.
 */
export async function readMyInvoiceTransferExpiry(
  api: FoundationAuthenticatedApi,
  number: string
): Promise<string | null> {
  const value = number.trim().toUpperCase();
  if (!INVOICE_NUMBER_PATTERN.test(value)) return null;
  const result = await api.rpc(
    "get_my_invoice_transfer_expiry",
    { p_invoice_number: value },
    { get: false }
  );
  if (result.error?.code === "PGRST202" || result.error?.code === "42883") return null;
  const read = await settleMemberCommand(
    Promise.resolve(result),
    z.strictObject({ invoice_number: z.literal(value), transfer_expired_at: instant.nullable() })
  );
  return read.transfer_expired_at;
}

export const invoiceBillingInput = z.strictObject({
  invoiceNumber: invoiceNumber,
  revision: z.number().int().positive(),
  buyerName: z.string().max(400),
  buyerAddress: z.string().max(800),
  buyerRegistrationNumber: z.string().max(100).nullable().optional(),
});
export type InvoiceBillingInput = z.infer<typeof invoiceBillingInput>;

/** Saves the billing details of an unpaid invoice at its current revision. */
export function saveMyInvoiceBilling(api: FoundationAuthenticatedApi, input: InvoiceBillingInput) {
  const value = invoiceBillingInput.parse(input);
  return settleMemberCommand(
    api.rpc(
      "save_my_invoice_billing",
      {
        p_invoice_number: value.invoiceNumber,
        p_revision: value.revision,
        p_buyer_name: value.buyerName,
        p_buyer_address: value.buyerAddress,
        p_buyer_registration_number: value.buyerRegistrationNumber?.trim() || null,
      },
      { get: false }
    ),
    customerInvoiceSchema.extend({ repeated: z.boolean() })
  );
}

export const invoicePaymentInput = z.strictObject({
  invoiceNumber: invoiceNumber,
  expectedTotalCents: cents,
  coolingOffConsent: z.boolean(),
});
export type InvoicePaymentInput = z.infer<typeof invoicePaymentInput>;

const invoiceQuote = z.strictObject({
  payment_id: z.uuid(),
  merchant_reference: z.string().min(1).max(100),
  amount_cents: z.string().regex(/^[0-9]{1,12}$/),
  currency: z.literal("ZAR"),
  status: z.literal("pending"),
  slots: z.number().int().min(1).max(250),
  reused: z.boolean(),
});

/**
 * "Pay now": the database starts (or returns) the invoice's Ozow payment, then
 * the Ozow request is opened as for any checkout. Returns Ozow's page. The
 * consent box must be ticked; the database records it once.
 */
export async function startMyInvoicePayment(
  api: FoundationAuthenticatedApi,
  ownerId: string,
  input: InvoicePaymentInput,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const value = invoicePaymentInput.parse(input);
  if (value.coolingOffConsent !== true)
    throw new FoundationInvoiceError(
      422,
      "Tick the box to confirm that your slots start as soon as you pay.",
      "invoice_refused"
    );
  const quote = await settleMemberCommand(
    api.rpc(
      "start_invoice_payment",
      {
        p_invoice_number: value.invoiceNumber,
        p_expected_total_cents: value.expectedTotalCents,
        p_cooling_off_consent: true,
      },
      { get: false }
    ),
    invoiceQuote
  );
  // The payment the database answered is this invoice's (its reference).
  if (!quote.merchant_reference.startsWith(value.invoiceNumber))
    throw new FoundationInvoiceError(
      503,
      "The payment could not be started. Please try again in a few minutes.",
      "invoice_response_invalid"
    );
  return openFoundationInvoiceCheckout(quote, ownerId, appUrl, service);
}

/** The route's answer for an invoice refusal, a checkout refusal or bad input. */
export function invoiceRouteRefusal(error: unknown): FoundationRefusal | null {
  if (error instanceof z.ZodError)
    return { status: 400, error: "Check the details and try again.", reason: "invoice_invalid" };
  if (error instanceof FoundationInvoiceError)
    return { status: error.status, error: error.message, reason: error.code };
  if (error instanceof FoundationBillingError)
    return error.status >= 500
      ? null
      : { status: error.status, error: error.message, reason: error.code ?? "billing_refused" };
  return null;
}

// ---------------------------------------------------------- payment link

/**
 * The invoice email's payment link (update 20261126053701): its payer sees
 * and pays the invoice without signing in. The link's token (32 random bytes,
 * base64url) is made by the email job; only its SHA-256 reaches the database,
 * which finds the invoice whose current link it is and lets its account act
 * with every rule of the member's Pay now. Server-side only, with the service
 * key; nothing here takes an invoice number, an account or an amount from the
 * browser.
 */
const invoiceLinkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** What the payer of a payment link reads when the account behind the invoice
 * cannot pay it now (its ID review, another open payment, its slot limit or
 * its package): the same neutral words for each, as hosted payment pages do,
 * so the link reveals nothing about the account. The invoice's own state
 * (paid, cancelled, a transfer being checked, a changed total) keeps the
 * member's words. */
const LINK_ACCOUNT_REFUSAL = `This invoice can't be paid online right now. Please ask the account holder to sign in and pay it, or email ${BILLING_EMAIL}.`;
const LINK_WORDING: InvoiceMemberWording = {
  reasons: new Map([
    ...MEMBER_REFUSALS,
    ...(
      [
        "invoice_buyer_unverified",
        "invoice_checkout_open",
        "slot_limit_reached",
        "package_active",
        "package_ended",
        "packages_not_on_sale",
      ] as const
    ).map((reason) => [reason, [409, LINK_ACCOUNT_REFUSAL]] as const),
  ]),
  unavailable: INVOICE_WORDING.unavailable,
};

/** The invoice a payment link names; null for a malformed, unknown, replaced
 * or expired link (or one whose account can no longer use the site). */
export async function readInvoiceByLink(
  token: string,
  service = createFoundationServiceApi()
): Promise<CustomerInvoice | null> {
  if (!invoiceLinkToken.safeParse(token).success) return null;
  try {
    return await settleMemberCommand(
      service.rpc("get_invoice_by_link", { p_token_hash: await hashFoundationInviteToken(token) }),
      customerInvoiceSchema
    );
  } catch (error) {
    if (error instanceof FoundationInvoiceError && error.status === 404) return null;
    throw error;
  }
}

export const invoiceLinkBillingInput = invoiceBillingInput
  .omit({ invoiceNumber: true })
  .extend({ token: invoiceLinkToken });

/** Saves the billing details of the invoice a payment link names. */
export async function saveInvoiceBillingByLink(
  input: z.infer<typeof invoiceLinkBillingInput>,
  service = createFoundationServiceApi()
) {
  const value = invoiceLinkBillingInput.parse(input);
  await settleInvoiceMemberCommand(
    service.rpc("save_invoice_billing_by_link", {
      p_token_hash: await hashFoundationInviteToken(value.token),
      p_revision: value.revision,
      p_buyer_name: value.buyerName,
      p_buyer_address: value.buyerAddress,
      p_buyer_registration_number: value.buyerRegistrationNumber?.trim() || null,
    }),
    customerInvoiceSchema.extend({ repeated: z.boolean() }),
    LINK_WORDING
  );
}

export const invoiceLinkPaymentInput = invoicePaymentInput
  .omit({ invoiceNumber: true })
  .extend({ token: invoiceLinkToken });

/** "Pay now" through a payment link: as the member's, then the Ozow request is
 * opened for the invoice's account, and Ozow sends the payer back to the
 * payment link page. Returns Ozow's page. */
export async function startInvoicePaymentByLink(
  input: z.infer<typeof invoiceLinkPaymentInput>,
  appUrl: string,
  service = createFoundationServiceApi()
) {
  const value = invoiceLinkPaymentInput.parse(input);
  if (value.coolingOffConsent !== true)
    throw new FoundationInvoiceError(
      422,
      "Tick the box to confirm that your slots start as soon as you pay.",
      "invoice_refused"
    );
  const { owner_id: ownerId, ...quote } = await settleInvoiceMemberCommand(
    service.rpc("start_invoice_payment_by_link", {
      p_token_hash: await hashFoundationInviteToken(value.token),
      p_expected_total_cents: value.expectedTotalCents,
      p_cooling_off_consent: true,
    }),
    invoiceQuote.extend({ owner_id: z.uuid() }),
    LINK_WORDING
  );
  // The payment the database answered is an invoice's (its reference).
  if (!/^VM-\d{4}-\d{6}(-\d{1,2})?$/.test(quote.merchant_reference))
    throw new FoundationInvoiceError(
      503,
      "The payment could not be started. Please try again in a few minutes.",
      "invoice_response_invalid"
    );
  try {
    const { checkoutUrl } = await openFoundationInvoiceCheckout(
      quote,
      ownerId,
      appUrl,
      service,
      INVOICE_LINK_PATH
    );
    return { checkoutUrl };
  } catch (error) {
    // Opening the Ozow request is refused for the account's own reasons (its
    // package, another payment): the link payer reads the same neutral words.
    if (error instanceof FoundationBillingError && error.status < 500)
      throw new FoundationInvoiceError(409, LINK_ACCOUNT_REFUSAL, "invoice_refused");
    throw error;
  }
}

// ---------------------------------------------------------------- staff

const STAFF_REFUSALS: ReadonlyMap<FoundationErrorReason, [number, string]> = new Map([
  [
    "invoice_issue_invalid",
    [422, "Enter the customer's email, the slot term, the number of slots and the days to pay."],
  ],
  ["invoice_account_unavailable", [404, "No confirmed account has that email."]],
  [
    "payment_account_unavailable",
    [409, "The customer's account cannot use slots now (closed or blocked)."],
  ],
  ["invoice_plan_unavailable", [409, "No slot for that term is on sale now."]],
  [
    "invoice_buyer_unverified",
    [409, "The customer's ID review must be accepted before an invoice is issued."],
  ],
  ["invoice_amount_above_limit", [422, "Invoices above R50 000 cannot be issued yet."]],
  [
    "slot_limit_reached",
    [409, "The person would hold more slots than their limit. Raise the limit first."],
  ],
  [
    "package_active",
    [
      409,
      "The person's Multi-listing package runs: Individual slots cannot be sold until its last 7 days, and a second package cannot start.",
    ],
  ],
  // Multi-listing package invoices (update 20261119025106).
  ["packages_not_on_sale", [409, "Multi-listing packages are not on sale."]],
  [
    "invoice_vat_status_changed",
    [409, "The VAT registration setting changed. Invoices need updating before one is issued."],
  ],
  [
    "invoice_request_conflict",
    [409, "This form was already used for another invoice. Reload the page and try again."],
  ],
  ["invoice_unavailable", [404, "No such invoice."]],
  ["invoice_paid", [409, "This invoice is paid: refund the payment instead."]],
  ["invoice_void", [409, "This invoice is already void."]],
  [
    "invoice_payment_open",
    [409, "A payment of this invoice is still open at Ozow. Try again when it has closed."],
  ],
  [
    "invoice_transfer_waiting",
    [
      409,
      "A bank transfer to this invoice waits for a second staff member. Confirm or decline it first.",
    ],
  ],
  ["bank_reference_required", [422, "Enter the bank reference from the bank statement."]],
  [
    "bank_reference_invalid",
    [422, "The bank reference is 4 to 60 letters, digits, spaces or . _ : / -."],
  ],
  [
    "bank_reference_used",
    [
      409,
      "A bank transfer with that reference, amount and date is already waiting or confirmed. Check the payments list before recording it.",
    ],
  ],
  [
    "cleared_date_invalid",
    [
      422,
      "Enter the date the money cleared: today or in the last 90 days, or an earlier date only to record again the money of an expired transfer (same reference, amount and date).",
    ],
  ],
  [
    "cooling_off_waiver_required",
    [422, "Confirm the customer agreed in writing to the cooling-off waiver."],
  ],
  [
    "staff_review_required",
    [403, "You need a current accepted ID review of your own to issue invoices."],
  ],
  ["staff_same_identity", [403, "Another staff member must invoice your own account."]],
  ["staff_referred_customer", [403, "Another staff member must invoice a customer you referred."]],
]);

async function settleInvoiceStaffCommand<T>(result: RpcResult, schema: z.ZodType<T>): Promise<T> {
  const settled = await result;
  const refusal = lookupDatabaseReason(STAFF_REFUSALS, settled.error);
  if (refusal) throw new FoundationStaffCommandError(refusal[0], refusal[1]);
  return settleStaffCommand(Promise.resolve(settled), schema);
}

export const issueStaffInvoiceInput = z.strictObject({
  accountEmail: z.string().trim().min(3).max(254),
  termDays: z.union([z.literal(30), z.literal(90), z.literal(180)]),
  slots: z.number().int().min(1).max(25),
  dueDays: z.number().int().min(1).max(30),
  reason: z.string().trim().min(5).max(500),
  requestId: z.uuid(),
});
export type IssueStaffInvoiceInput = z.infer<typeof issueStaffInvoiceInput>;

/** Issues an invoice (audited). The same request id again returns the first. */
export function issueStaffInvoice(api: FoundationAuthenticatedApi, input: IssueStaffInvoiceInput) {
  const value = issueStaffInvoiceInput.parse(input);
  return settleInvoiceStaffCommand(
    api.rpc(
      "issue_staff_invoice",
      {
        p_account_email: value.accountEmail,
        p_term_days: value.termDays,
        p_slots: value.slots,
        p_due_days: value.dueDays,
        p_reason: staffReason.parse(value.reason),
        p_request_id: value.requestId,
      },
      { get: false }
    ),
    staffInvoiceSchema.extend({ repeated: z.boolean() })
  );
}

export const invoiceTransferInput = z.strictObject({
  invoiceNumber: invoiceNumber,
  bankReference: z.string().max(200),
  clearedOn: z.iso.date(),
  coolingOffWaiver: z.boolean(),
  reason: z.string().trim().min(5).max(478),
});

/** Records a cleared bank transfer to an invoice: the invoice's order, waiting
 * for a second staff member, whose confirmation pays the invoice (audited). */
export async function recordStaffInvoiceTransfer(
  api: FoundationAuthenticatedApi,
  input: z.infer<typeof invoiceTransferInput>
) {
  const value = invoiceTransferInput.parse(input);
  if (value.coolingOffWaiver !== true)
    throw new FoundationStaffCommandError(
      422,
      "Confirm the customer agreed in writing to the cooling-off waiver."
    );
  return settleInvoiceStaffCommand(
    api.rpc(
      "record_staff_invoice_transfer",
      {
        p_invoice_number: value.invoiceNumber,
        p_bank_reference: value.bankReference.trim().replace(/\s+/g, " "),
        p_cleared_on: value.clearedOn,
        p_cooling_off_waiver: true,
        p_reason: value.reason,
      },
      { get: false }
    ),
    z.object({
      transfer_id: z.uuid(),
      status: z.literal("awaiting_confirmation"),
      invoice_number: invoiceNumber,
      repeated: z.boolean(),
    })
  );
}

/** Voids an unpaid invoice no payment attempt can still pay (audited). */
export function voidStaffInvoice(
  api: FoundationAuthenticatedApi,
  invoiceId: string,
  reason: string
) {
  return settleInvoiceStaffCommand(
    api.rpc(
      "void_staff_invoice",
      { p_invoice_id: z.uuid().parse(invoiceId), p_reason: staffReason.parse(reason) },
      { get: false }
    ),
    staffInvoiceSchema.extend({ status: z.literal("void"), repeated: z.boolean() })
  );
}

/** The latest 50 invoices and how many are unpaid. */
export function readStaffInvoices(api: FoundationAuthenticatedApi) {
  return settleInvoiceStaffCommand(
    api.rpc("get_staff_invoices", {}, { get: false }),
    z.strictObject({
      unpaid: z.number().int().nonnegative(),
      items: z.array(staffInvoiceSchema).max(50),
    })
  );
}

/** One invoice by number as staff see it; null when there is none. */
export async function readStaffInvoice(
  api: FoundationAuthenticatedApi,
  number: string
): Promise<StaffInvoice | null> {
  const value = number.trim().toUpperCase();
  if (!INVOICE_NUMBER_PATTERN.test(value)) return null;
  try {
    return await settleInvoiceStaffCommand(
      api.rpc("get_staff_invoice", { p_invoice_number: value }, { get: false }),
      staffInvoiceSchema
    );
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.status === 404) return null;
    throw error;
  }
}
