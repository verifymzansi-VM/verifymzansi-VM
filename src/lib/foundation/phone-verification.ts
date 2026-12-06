import "server-only";

import { z } from "zod";
import type { FoundationServiceApi } from "./service-api";
import { hasDatabaseMessage, hasDatabaseReason, type FoundationErrorReason } from "./error-reasons";
import { sendOtpSms } from "../services/sms";
import {
  foundationPhoneSendSchema,
  foundationPhoneVerifySchema,
  foundationPhoneChallengeSchema,
} from "./phone-verification-input";
const claimed = z.strictObject({
  challenge_id: z.uuid(),
  phone: z.string().regex(/^\+27[6-8][0-9]{8}$/),
  otp_hash: z.string().regex(/^v1\.[0-9a-f]{32}\.[0-9a-f]{64}$/),
});
const proof = z.strictObject({
  verified: z.literal(true),
  reused: z.boolean(),
  proof_id: z.uuid(),
});

/** Why the database sends no code for a number (each raised as PT409 before a
 * challenge is stored), or why a typed code found the number taken. */
export const FOUNDATION_PHONE_REFUSALS = [
  "phone_already_verified",
  "phone_change_cooldown",
  "phone_change_identity_required",
  "phone_banned",
  "phone_in_use",
] as const satisfies readonly FoundationErrorReason[];
export type FoundationPhoneRefusal = (typeof FOUNDATION_PHONE_REFUSALS)[number];
/** A number blocked by a ban is refused (403, recorded as a security event);
 * the others conflict with the account's or another account's state (409). */
const refusalStatus = (refusal: FoundationPhoneRefusal) => (refusal === "phone_banned" ? 403 : 409);

export class FoundationPhoneError extends Error {
  override name = "FoundationPhoneError";
  constructor(
    readonly status: 400 | 403 | 409 | 429 | 503,
    /** A refusal the member is told about by name. */
    readonly refusal?: FoundationPhoneRefusal,
    /** For phone_change_cooldown: when a change of number is allowed, if known. */
    readonly changeAllowedFrom?: Date
  ) {
    super("Phone verification could not be completed");
  }
}
/** The site-wide daily limit on SMS codes is reached (PT429 sms_daily_limit,
 * update 20261120074411_sms_daily_limit.sql): the database stored no
 * challenge, so no SMS is sent until midnight, South African time. The member
 * is asked to try again later; the request is logged with this reason, and
 * staff see the limit's cost alarm. */
export class FoundationSmsDailyLimitError extends FoundationPhoneError {
  override name = "FoundationSmsDailyLimitError";
  /** Logged with the failed request (see describeRequestFailure). */
  readonly reason = "sms_daily_limit" satisfies FoundationErrorReason;
  constructor() {
    super(503);
  }
}
const utcTime = z.iso.datetime();
/** The cooldown end the database gives as the refusal's hint, when valid. */
function changeAllowedFrom(hint: unknown) {
  const parsed = utcTime.safeParse(hint);
  return parsed.success ? new Date(parsed.data) : undefined;
}
const bytesToHex = (bytes: Uint8Array) =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
const hexToBytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g)!, (value) => Number.parseInt(value, 16));
type PhoneEnvironment = Readonly<Record<string, string | undefined>>;
async function otpKey(environment: PhoneEnvironment) {
  const raw = environment.FOUNDATION_PHONE_OTP_KEY;
  if (!raw || !/^[0-9a-f]{64}$/i.test(raw) || new Set(raw.toLowerCase()).size < 8)
    throw new FoundationPhoneError(503);
  return crypto.subtle.importKey("raw", hexToBytes(raw), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}
function generateCode() {
  const value = new Uint32Array(1);
  // Rejection sampling keeps all one million codes equally likely.
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= 4294000000);
  return String(value[0] % 1000000).padStart(6, "0");
}
const message = (owner: string, phone: string, nonce: string, code: string) =>
  new TextEncoder().encode([owner, phone, nonce, code].join("\0"));
function failed(error: { code?: string }) {
  throw new FoundationPhoneError(
    error.code === "42501"
      ? 403
      : error.code === "PT409" || error.code === "23505"
        ? 409
        : error.code === "22023"
          ? 400
          : 503
  );
}

/** Caller id comes only from the verified server account context. No code,
 * stored digest or recipient is ever returned to the browser. The separate
 * random key stays outside the database; a copied DB digest cannot test codes.
 * Delivery is attempted once. A failure never retries the SMS implicitly.
 * Before any challenge is stored, SQL refuses (PT409, with a listed reason) a
 * number already verified on this account, a change of number that is not
 * allowed yet, and a number another account holds, so no SMS is paid for a
 * code that could not be used; finalization keeps every check. Over the
 * site-wide daily limit on codes SQL stores nothing either (PT429). */
export async function issueFoundationPhoneChallenge(
  api: FoundationServiceApi,
  owner: string,
  input: unknown,
  environment: PhoneEnvironment = process.env,
  deliver: (phone: string, code: string) => Promise<{ success: boolean }> = (phone, code) =>
    sendOtpSms(phone, code, { retry: false })
) {
  const parsed = foundationPhoneSendSchema.safeParse(input);
  if (!z.uuid().safeParse(owner).success || !parsed.success) throw new FoundationPhoneError(400);
  const key = await otpKey(environment);
  const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const code = generateCode();
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    message(owner, parsed.data.phone, nonce, code)
  );
  const hash = `v1.${nonce}.${bytesToHex(new Uint8Array(signature))}`;
  const result = await api.rpc("create_verification_phone_challenge", {
    p_owner: owner,
    p_phone: parsed.data.phone,
    p_hash: hash,
  });
  if (result.error) {
    const { error } = result;
    const refusal =
      error.code === "PT409"
        ? FOUNDATION_PHONE_REFUSALS.find((reason) => hasDatabaseReason(error, reason))
        : undefined;
    if (refusal)
      throw new FoundationPhoneError(
        refusalStatus(refusal),
        refusal,
        refusal === "phone_change_cooldown" ? changeAllowedFrom(error.hint) : undefined
      );
    if (error.code === "PT429" && hasDatabaseReason(error, "sms_daily_limit"))
      throw new FoundationSmsDailyLimitError();
    failed(error);
  }
  const created = foundationPhoneChallengeSchema.safeParse(result.data);
  if (!created.success) throw new FoundationPhoneError(503);
  try {
    if (!(await deliver(parsed.data.phone, code)).success) throw new Error();
  } catch {
    throw new FoundationPhoneError(503);
  }
  return created.data;
}

export async function verifyFoundationPhoneChallenge(
  api: FoundationServiceApi,
  owner: string,
  input: unknown,
  environment: PhoneEnvironment = process.env
) {
  const parsed = foundationPhoneVerifySchema.safeParse(input);
  if (!z.uuid().safeParse(owner).success || !parsed.success) throw new FoundationPhoneError(400);
  const key = await otpKey(environment);
  // SQL increments the bounded attempt count atomically before any comparison.
  const result = await api.rpc("claim_verification_phone_attempt", {
    p_owner: owner,
    p_challenge: parsed.data.challenge_id,
  });
  // PT409 here means the code expired, was replaced or used up its attempts:
  // the member asks for a new code (400), never "number in use" (409).
  if (result.error?.code === "PT409") throw new FoundationPhoneError(400);
  if (result.error) failed(result.error);
  const current = claimed.safeParse(result.data);
  if (!current.success || current.data.challenge_id !== parsed.data.challenge_id)
    throw new FoundationPhoneError(503);
  const [, nonce, signature] = current.data.otp_hash.split(".");
  const matches = await crypto.subtle.verify(
    "HMAC",
    key,
    hexToBytes(signature),
    message(owner, current.data.phone, nonce, parsed.data.code)
  );
  if (!matches) throw new FoundationPhoneError(400);
  const finalized = await api.rpc("finalize_verification_phone", {
    p_owner: owner,
    p_challenge: parsed.data.challenge_id,
    p_expected_hash: current.data.otp_hash,
  });
  // 23505: another account proved the number while this code was open.
  if (finalized.error?.code === "23505") throw new FoundationPhoneError(409, "phone_in_use");
  // PT409 phone_banned: the number was banned after its code was sent.
  if (finalized.error?.code === "PT409" && hasDatabaseReason(finalized.error, "phone_banned"))
    throw new FoundationPhoneError(refusalStatus("phone_banned"), "phone_banned");
  // PT409 "contact change not eligible": the change stopped being allowed
  // after the code was sent (usually the ID review was revoked meanwhile).
  if (
    finalized.error?.code === "PT409" &&
    hasDatabaseMessage(finalized.error, "contactChangeNotEligible")
  )
    throw new FoundationPhoneError(
      refusalStatus("phone_change_identity_required"),
      "phone_change_identity_required"
    );
  // Other PT409: this code was superseded.
  if (finalized.error?.code === "PT409") throw new FoundationPhoneError(400);
  if (finalized.error) failed(finalized.error);
  if (!proof.safeParse(finalized.data).success) throw new FoundationPhoneError(503);
  return { verified: true as const };
}
