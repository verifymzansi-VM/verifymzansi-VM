import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { input, instant, settle, slug, staffReason, text } from "./organisations";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";
import { parseAcquisitionCookie } from "../analytics/acquisition";
import { hasDatabaseReason, type FoundationErrorReason } from "./error-reasons";
import { PARTNER_AGREEMENT_VERSION } from "../partners/partner-agreement";

const cents = z.string().regex(/^[0-9]{1,15}$/);
/** An amount due: approved commission less a clawback, so it can be below zero. */
const signedCents = z.string().regex(/^-?[0-9]{1,15}$/);
const commissionStatus = z.enum(["pending", "approved", "paid", "reversed"]);
const utmKey = z.enum(["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]);

const acquisition = z.strictObject({
  partner_code: z
    .string()
    .regex(/^[A-Za-z0-9]{4,16}$/)
    .optional(),
  organisation_slug: slug.optional(),
  source: z.enum(["direct", "organic", "social", "paid_campaign", "strategic_invite"]).optional(),
  campaign: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,79}$/)
    .optional(),
  landing_path: z
    .string()
    .max(300)
    .regex(/^[/][A-Za-z0-9/_.~-]*$/)
    .optional(),
  referrer_host: z
    .string()
    .max(200)
    .regex(/^[a-z0-9-]+([.][a-z0-9-]+)+$/)
    .optional(),
  utm: z.partialRecord(utmKey, text(1, 100, false)).default({}),
  first_touch_at: instant.optional(),
});
/** First-touch attribution for the signed-in member, from the first-visit
 * cookie. Only the first record counts and only within 7 days of sign-up. */
export async function recordFoundationAcquisition(api: FoundationAuthenticatedApi, value: unknown) {
  const v = input(acquisition, value);
  return settle(
    api.rpc("record_my_acquisition", {
      p_utm: v.utm,
      ...(v.partner_code === undefined ? {} : { p_partner_code: v.partner_code }),
      ...(v.organisation_slug === undefined ? {} : { p_organisation_slug: v.organisation_slug }),
      ...(v.source === undefined ? {} : { p_source: v.source }),
      ...(v.campaign === undefined ? {} : { p_campaign: v.campaign }),
      ...(v.landing_path === undefined ? {} : { p_landing_path: v.landing_path }),
      ...(v.referrer_host === undefined ? {} : { p_referrer_host: v.referrer_host }),
      ...(v.first_touch_at === undefined ? {} : { p_first_touch_at: v.first_touch_at }),
    }),
    z.strictObject({
      source: z
        .enum([
          "direct",
          "organic",
          "social",
          "paid_campaign",
          "strategic_invite",
          "partner",
          "organisation",
        ])
        .nullable(),
      recorded: z.boolean(),
    })
  );
}

export async function recordRestoredAcquisitionCookie(
  api: FoundationAuthenticatedApi,
  cookie: string
) {
  if (cookie.length > 4096) return;
  const touch = parseAcquisitionCookie(cookie);
  if (!touch) return;
  const value: Record<string, unknown> = {};
  const fields = {
    partner_code: touch.partnerCode,
    organisation_slug: touch.organisationSlug,
    campaign:
      typeof touch.campaignId === "string"
        ? touch.campaignId.trim().toLowerCase().replace(/\s+/g, "-")
        : undefined,
    source: typeof touch.source === "string" ? touch.source.toLowerCase() : undefined,
    landing_path: touch.landingPath,
    referrer_host: touch.referrerHost,
    first_touch_at: touch.firstTouchAt,
  } as const;
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const field = acquisition.shape[key].safeParse(fields[key]);
    if (field.success && field.data !== undefined) value[key] = field.data;
  }
  const utm: Record<string, string> = {};
  for (const key of utmKey.options) {
    const field = text(1, 100, false).safeParse(touch.utm?.[key]);
    if (field.success) utm[key] = field.data;
  }
  if (Object.keys(value).length || Object.keys(utm).length)
    await recordFoundationAcquisition(api, { ...value, utm });
}

/** The caller's partner summary, or null when they are not a partner. */
export async function readFoundationPartnerDashboard(api: FoundationAuthenticatedApi) {
  return settle(
    api.rpc("my_partner_dashboard"),
    z
      .strictObject({
        code: z.string().regex(/^[A-Z0-9]{4,16}$/),
        status: z.enum(["pending", "active", "suspended"]),
        rate_bps: z.number().int().min(0).max(5000),
        referrals: z.number().int().min(0),
        paying_referrals: z.number().int().min(0),
        totals: z.partialRecord(commissionStatus, cents),
        recent: z
          .array(
            z.strictObject({
              id: z.uuid(),
              amount_cents: cents,
              base_cents: cents,
              status: commissionStatus,
              created_at: instant,
              eligible_at: instant,
              paid_at: instant.nullable(),
            })
          )
          .max(50),
        agreement_version: z.literal(PARTNER_AGREEMENT_VERSION).nullable(),
        agreement_accepted_at: instant.nullable(),
        due_cents: signedCents,
        clawback_cents: cents,
        payouts: z
          .array(
            z.strictObject({
              id: z.uuid(),
              created_at: instant,
              reference: z.string().min(3).max(120),
              amount_cents: cents,
            })
          )
          .max(12),
      })
      .nullable()
  );
}

/** The partner accepts the partner agreement by typing their full name. */
export async function acceptFoundationPartnerAgreement(
  api: FoundationAuthenticatedApi,
  value: unknown
) {
  const v = input(
    z.strictObject({
      version: z.literal(PARTNER_AGREEMENT_VERSION),
      signed_name: text(2, 160, false),
    }),
    value
  );
  return settle(
    api.rpc("accept_partner_agreement", { p_version: v.version, p_signed_name: v.signed_name }),
    z.strictObject({
      agreement_version: z.literal(PARTNER_AGREEMENT_VERSION),
      agreement_accepted_at: instant,
    })
  );
}

/** Whether the member may still type a partner's code: within 7 days of
 * sign-up, before their first payment, while no partner is linked. */
export async function readFoundationPartnerCodeBox(api: FoundationAuthenticatedApi) {
  return settle(api.rpc("my_partner_code_box"), z.strictObject({ open: z.boolean() }));
}

/** Why a partner code was not accepted, in words the member can act on. */
export class PartnerCodeError extends Error {
  constructor(
    readonly reason: "unknown" | "closed" | "own" | "invalid",
    message: string
  ) {
    super(message);
    this.name = "PartnerCodeError";
  }
}

/** Links the member to the partner whose code they typed. */
export async function enterFoundationPartnerCode(api: FoundationAuthenticatedApi, value: unknown) {
  const parsed = z
    .strictObject({
      code: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9]{4,16}$/),
    })
    .safeParse(value);
  if (!parsed.success)
    throw new PartnerCodeError("invalid", "A partner code is 4 to 16 letters and numbers.");
  const { data, error } = await api.rpc("enter_partner_code", { p_code: parsed.data.code });
  if (hasDatabaseReason(error, "partner_code_unknown"))
    throw new PartnerCodeError(
      "unknown",
      "We could not find that partner code. Check it with your partner."
    );
  if (hasDatabaseReason(error, "partner_code_own"))
    throw new PartnerCodeError("own", "Your own partner code does not count.");
  if (hasDatabaseReason(error, "partner_code_closed"))
    throw new PartnerCodeError(
      "closed",
      "A partner code can be added only within 7 days of signing up, before your first payment, and once."
    );
  if (hasDatabaseReason(error, "partner_code_invalid"))
    throw new PartnerCodeError("invalid", "A partner code is 4 to 16 letters and numbers.");
  return settle(
    Promise.resolve({ data, error }),
    z.strictObject({ partner_code: z.string().regex(/^[A-Z0-9]{4,16}$/), linked: z.literal(true) })
  );
}

// ── Staff (partner:manage, recent second factor) ────────────────────────

const partnerChange = z.strictObject({
  account_id: z.uuid(),
  action: z.enum(["create", "activate", "suspend"]),
  code: z
    .string()
    .regex(/^[A-Z0-9]{4,16}$/)
    .optional(),
  reason: staffReason,
});
const partnerResult = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  status: z.enum(["pending", "active", "suspended"]),
  commission_bps: z.number().int().nullable(),
  revision: z.number().int().min(1),
});
// Staff refusals of the partner commands, in words (20261204101513_partner_programme.sql).
const PARTNER_STAFF_REFUSALS: Array<[FoundationErrorReason, string]> = [
  [
    "partner_agreement_required",
    "The partner has not accepted the partner agreement yet. They accept it on their partner page first.",
  ],
  ["verification_required", "The partner needs an accepted ID review first."],
  ["payout_changed", "The amount due changed. Reload the page and check it before recording."],
  ["payout_below_minimum", "A payout is at least R100. Less carries over to next month."],
  [
    "partner_not_payable",
    "This partner cannot be paid now: they are not switched on, or their ID review is not current.",
  ],
  ["staff_review_required", "You need an accepted ID review of your own to record a payout."],
  ["staff_same_identity", "A different staff member must record this payout."],
  ["staff_referred_customer", "A different staff member must pay the partner who referred you."],
];
async function partnerStaffCommand<T>(
  request: PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string; details?: string } | null;
  }>,
  schema: z.ZodType<T>
) {
  const result = await request;
  const known = PARTNER_STAFF_REFUSALS.find(([reason]) => hasDatabaseReason(result.error, reason));
  if (known) throw new FoundationStaffCommandError(409, known[1]);
  return settleStaffCommand(Promise.resolve(result), schema);
}

export function saveRestoredPartner(api: FoundationAuthenticatedApi, value: unknown) {
  const v = partnerChange.extend({ note: text(1, 1000, true).optional() }).parse(value);
  return partnerStaffCommand(
    api.rpc(
      "save_frontend_partner",
      {
        p_account: v.account_id,
        p_action: v.action,
        p_reason: v.reason,
        ...(v.code === undefined ? {} : { p_code: v.code }),
        ...(v.note === undefined ? {} : { p_note: v.note }),
      },
      { get: false }
    ),
    partnerResult
  );
}
export async function saveFoundationPartner(api: FoundationAuthenticatedApi, value: unknown) {
  const v = input(partnerChange, value);
  return settle(
    api.rpc("staff_save_partner", {
      p_account: v.account_id.toLowerCase(),
      p_action: v.action,
      p_reason: v.reason,
      ...(v.code === undefined ? {} : { p_code: v.code }),
    }),
    partnerResult
  );
}

// Commissions are paid only by a payout (recordRestoredPartnerPayout).
const commissionDecision = z.strictObject({
  commission_id: z.uuid(),
  action: z.enum(["approve", "reverse"]),
  reason: staffReason,
});
function commissionRpc(api: FoundationAuthenticatedApi, v: z.infer<typeof commissionDecision>) {
  return api.rpc("staff_decide_commission", {
    p_commission: v.commission_id.toLowerCase(),
    p_action: v.action,
    p_reason: v.reason,
  });
}
export async function decideFoundationCommission(api: FoundationAuthenticatedApi, value: unknown) {
  return settle(
    commissionRpc(api, input(commissionDecision, value)),
    z.strictObject({ id: z.uuid(), status: commissionStatus })
  );
}

export function decideRestoredCommission(api: FoundationAuthenticatedApi, value: unknown) {
  const v = commissionDecision.parse(value);
  const expected = { approve: "approved", reverse: "reversed" } as const;
  return settleStaffCommand(
    commissionRpc(api, v),
    z.strictObject({ id: z.literal(v.commission_id), status: z.literal(expected[v.action]) })
  );
}

export function readRestoredPartnerAdmin(api: FoundationAuthenticatedApi, actorId: string) {
  const rate = z.number().int().min(0).max(5000);
  return settleStaffCommand(
    api.rpc("get_frontend_partner_admin", {}, { get: false }),
    z.strictObject({
      actor_id: z.literal(actorId),
      default_rate_bps: rate,
      partners: z
        .array(
          z.strictObject({
            id: z.uuid(),
            account_id: z.uuid(),
            code: z.string().regex(/^[A-Z0-9]{4,16}$/),
            status: z.enum(["pending", "active", "suspended"]),
            commission_bps: rate.nullable(),
            created_at: instant,
            display_name: z.string().max(120).nullable(),
            referrals: z.number().int().nonnegative(),
            agreement_accepted_at: instant.nullable(),
            agreement_signed_name: z.string().max(160).nullable(),
            due_cents: signedCents,
          })
        )
        .max(500),
      commissions: z
        .array(
          z.strictObject({
            id: z.uuid(),
            partner_id: z.uuid(),
            partner_code: z.string().regex(/^[A-Z0-9]{4,16}$/),
            base_cents: cents,
            amount_cents: cents,
            rate_bps: rate,
            status: commissionStatus,
            eligible_at: instant,
            created_at: instant,
            payment_status: z.enum([
              "pending",
              "complete",
              "failed",
              "cancelled",
              "expired",
              "refunded",
              "chargeback",
            ]),
          })
        )
        .max(200),
    })
  );
}

/** One bank transfer to a partner, recorded before it is made: it pays every
 * approved commission and takes off every clawback, for exactly the amount
 * staff saw (`expected_cents`). The same request id returns the same payout. */
export function recordRestoredPartnerPayout(api: FoundationAuthenticatedApi, value: unknown) {
  const v = z
    .strictObject({
      partner_id: z.uuid(),
      expected_cents: z.number().int().min(10_000).max(Number.MAX_SAFE_INTEGER),
      reference: text(3, 120, false),
      reason: staffReason,
      request_id: z.uuid(),
    })
    .parse(value);
  return partnerStaffCommand(
    api.rpc(
      "staff_record_partner_payout",
      {
        p_partner: v.partner_id.toLowerCase(),
        p_expected_cents: v.expected_cents,
        p_reference: v.reference,
        p_reason: v.reason,
        p_request_id: v.request_id.toLowerCase(),
      },
      { get: false }
    ),
    z.strictObject({
      id: z.uuid(),
      partner_id: z.literal(v.partner_id.toLowerCase()),
      amount_cents: cents,
      commission_cents: cents,
      clawback_cents: cents,
      reference: z.string(),
      created_at: instant,
      repeated: z.boolean(),
    })
  );
}
