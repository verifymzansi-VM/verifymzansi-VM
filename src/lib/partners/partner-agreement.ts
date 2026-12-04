/**
 * The partner agreement: the binding text, shown on the partner guide
 * (/partner-programme) and on the partner's own page, where the partner
 * accepts it by typing their full name (api.accept_partner_agreement). One
 * module, so the two never differ. The database accepts only this version
 * (database/foundation/updates/20261204101513_partner_programme.sql).
 */
export const PARTNER_AGREEMENT_VERSION = "partner-agreement-v1";

/** The rate every partner earns, in basis points (20%). */
export const PARTNER_RATE_BPS = 2000;
/** The smallest payout, in cents (R100). */
export const PARTNER_MIN_PAYOUT_CENTS = 10_000;
/** Months after a business's first payment in which its payments earn commission. */
export const PARTNER_COMMISSION_MONTHS = 12;
/** Days after sign-up in which a link or code still counts. */
export const PARTNER_LINK_DAYS = 7;

export const PARTNER_AGREEMENT_POINTS = [
  "We pay you 20% of what each business you referred pays us for its own slots and packages, excluding VAT, on payments made in the 12 months after that business's first payment.",
  "No commission on free posts, Business Sponsor or government contracts, your own purchases, purchases by any account using your ID, or refunded payments. A part refund cancels that payment's commission; a refund of one slot cancels that slot's commission.",
  "Each commission waits 30 days. We pay approved commission once a month by EFT into a bank account in your name (or your company's), once it reaches R100; less carries over to the next month. Commission on a payment with a refund in progress waits for the next payout. We pay while your partnership is switched on and your ID review is current. A refund after we paid you comes off your next payout; if the partnership ends before that is earned back, we write it off.",
  'Say that you earn a commission whenever you recommend us (for example "#ad" or "I earn a commission").',
  "Never give any part of your commission to a buyer as a discount or gift.",
  'Never take money from anyone, open an account or do the ID check for someone else, or promise that a post will be approved. Message only people who agreed to hear from you. Say "ID-reviewed", not "verified" or "guaranteed".',
  "We keep records of your referrals, commissions and payouts for 7 years. Commission is income and your own tax is your responsibility; ask us for a yearly total.",
  "We give 30 days' notice of any change. Either side may end the partnership by email. If you break a rule, the partnership ends and commission earned through the breach is cancelled; commission earned properly is still paid.",
  "South African law applies.",
] as const;
