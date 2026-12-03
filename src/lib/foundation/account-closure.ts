import "server-only";

import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationRefusal } from "./owner-route";
import { hasDatabaseMessage, hasDatabaseReason } from "./error-reasons";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";
import { checkRateLimit } from "@/lib/utils/rate-limit";
import {
  ACCOUNT_CLOSURE_SESSION_REFUSED,
  ACCOUNT_CLOSURE_SIGN_IN_MINUTES,
  ACCOUNT_CLOSURE_WORD,
  ACCOUNT_CLOSURE_UNKNOWN_OUTCOME,
  accountErasureDeadline,
  confirmsAccountClosure,
} from "@/lib/account/account-closure";

/** A refusal of api.close_my_account the member can act on. */
class AccountClosureRefusal extends Error {
  override name = "AccountClosureRefusal";
  constructor(readonly refusal: FoundationRefusal) {
    super(refusal.reason);
  }
}

const closureRequest = z.strictObject({
  confirmation: z.string().max(64).refine(confirmsAccountClosure),
});

const timestamp = z
  .string()
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)));

const closureReply = z.object({
  status: z.literal("closed"),
  closed_at: timestamp,
  erase_after: timestamp,
  request_id: z.uuid(),
});

const recentSignInRequired = () =>
  new AccountClosureRefusal({
    status: 401,
    error: `For your safety, sign in again, then delete your account within ${ACCOUNT_CLOSURE_SIGN_IN_MINUTES} minutes.`,
    reason: "recent_sign_in_required",
    code: "reauthentication_required",
  });

/** The request was sent and its outcome is unknown: the account may be closed. */
const outcomeUnknown = () =>
  new AccountClosureRefusal({
    status: 503,
    error: ACCOUNT_CLOSURE_UNKNOWN_OUTCOME,
    reason: "outcome_unknown",
    code: "outcome_unknown",
  });

/** A code the database (SQLSTATE) or PostgREST (PGRST…) gave: the request was
 * answered, so its transaction did not commit. Anything else (no reply, a
 * gateway error) leaves the outcome unknown. */
const ANSWERED_CODE = /^(?:[0-9A-Z]{5}|PGRST\d{3})$/;

/** What the database's refusal means for the member. */
function refusalOf(error: { code?: string | null; details?: string | null }) {
  if (error.code === "42501" && hasDatabaseReason(error, "recent_sign_in_required"))
    return recentSignInRequired();
  if (error.code === "42501" && hasDatabaseReason(error, "staff_account"))
    return new AccountClosureRefusal({
      status: 409,
      error:
        "A staff account can't be deleted while it has a staff role. Ask another administrator to end your staff roles first.",
      reason: "staff_account",
    });
  // No live session, or the address is not confirmed (internal.account_closing_actor).
  // A second request sent before an earlier one closed the account (two tabs)
  // lands here too: the closure ended its session after it was verified.
  if (error.code === "42501")
    return new AccountClosureRefusal({
      status: 401,
      error: ACCOUNT_CLOSURE_SESSION_REFUSED,
      reason: "session_required",
      code: "session_required",
    });
  if (error.code === "PT404" && hasDatabaseReason(error, "account_unavailable"))
    return new AccountClosureRefusal({
      status: 404,
      error: "This account no longer exists.",
      reason: "account_unavailable",
    });
  // The only owner of an organisation that has not ended (internal.close_my_account).
  if (error.code === "PT409" && hasDatabaseReason(error, "sole_organisation_owner"))
    return new AccountClosureRefusal({
      status: 409,
      error:
        "You are the only owner of an organisation. Make another administrator its owner first, or ask staff to end the organisation, then delete your account.",
      reason: "sole_organisation_owner",
    });
  if (typeof error.code !== "string" || !ANSWERED_CODE.test(error.code)) return outcomeUnknown();
  // Any other answered error rolled the whole closure back, including sign-in
  // that could not be blocked or a session that could not be ended (55000,
  // internal.close_account_now).
  return new AccountClosureRefusal({
    status: 503,
    error: "Your account could not be closed. Nothing was changed; try again in a few minutes.",
    reason: "closure_failed",
  });
}

/** The verified caller (owner-route.ts): `signedInAt` comes only from a
 * password or Google sign-in in this session (foundationLatestSignIn). */
type Caller = { accountId: string; signedInAt?: number | null };

/**
 * Closes the caller's own account (api.close_my_account). Before the call:
 * the typed word, a per-account limit, and a password or Google sign-in in
 * the last 15 minutes. The database enforces the same sign-in rule
 * (internal.account_closing_actor, since privacy tightening 2, applied in
 * production on 19 Nov 2026); checking it here first saves a database call
 * and words the refusal the same way. The database decides the rest: the
 * session's own account, never a staff account; the posts leave the site,
 * sign-in is blocked, every session ends, and the account is erased 30 days
 * later. Exactly one call, never retried.
 */
export async function closeMyAccount(
  api: FoundationAuthenticatedApi,
  input: unknown,
  caller: Caller | undefined,
  now = Date.now()
) {
  closureRequest.parse(input);
  if (!caller) throw new Error("Verified caller required");
  const limit = await checkRateLimit({
    key: caller.accountId,
    action: "account:delete",
    degradedMode: "block",
  });
  if (limit.degraded || limit.limited)
    throw new AccountClosureRefusal(
      limit.degraded
        ? { status: 503, error: "Protection is temporarily unavailable", reason: "limiter" }
        : {
            status: 429,
            error: "Too many requests; try again shortly",
            reason: "rate_limited",
            code: "rate_limited",
            retryAfter: limit.retryAfter ?? 60,
          }
    );
  const signedInAt = caller.signedInAt ?? null;
  if (signedInAt === null || now / 1000 - signedInAt > ACCOUNT_CLOSURE_SIGN_IN_MINUTES * 60)
    throw recentSignInRequired();

  let reply: { data: unknown; error: { code?: string | null; details?: string | null } | null };
  try {
    reply = await api.rpc("close_my_account", {}, { get: false });
  } catch {
    throw outcomeUnknown();
  }
  if (reply.error) throw refusalOf(reply.error);
  const closed = closureReply.safeParse(reply.data);
  // Answered without an error, so it committed; but the dates are unreadable.
  if (!closed.success) throw outcomeUnknown();
  return {
    status: "closed" as const,
    closedAt: closed.data.closed_at,
    eraseAfter: closed.data.erase_after,
    eraseBy: accountErasureDeadline(new Date(closed.data.erase_after)).toISOString(),
  };
}

/** The route's refusal for an error thrown by closeMyAccount, or null. */
export function accountClosureRefusal(error: unknown): FoundationRefusal | null {
  if (error instanceof AccountClosureRefusal) return error.refusal;
  if (error instanceof z.ZodError)
    return {
      status: 422,
      error: `Type ${ACCOUNT_CLOSURE_WORD} to confirm.`,
      reason: "confirmation_required",
    };
  return null;
}

// ── Staff deletion tools (20261130230100_staff_tools_and_closure_credit.sql) ──

const instant = z.iso.datetime({ offset: true });

/** Where a deletion request's account stands (api.get_account_erasure). */
const staffErasure = z.object({
  request_id: z.uuid(),
  status: z.enum(["no_account", "not_ordered", "scheduled", "held", "erased", "removed"]),
  closed_at: instant.optional(),
  erase_after: instant.optional(),
  erased_at: instant.nullable().optional(),
  held_by: z.string().max(40).nullable().optional(),
});
export type StaffErasure = z.infer<typeof staffErasure>;

const creditLine = z.strictObject({
  payment_id: z.uuid(),
  line_id: z.uuid(),
  plan: z.string().max(200).nullable(),
  starts_at: instant,
  ends_at: instant,
  unused_days: z.number().int().nonnegative(),
  daily_cents: z.number().nonnegative(),
  credit_cents: z.number().int().nonnegative(),
  fee_cents: z.number().int().nonnegative(),
  left_cents: z.number().int().nonnegative(),
});
const closureCredit = z.union([
  z.strictObject({ request_id: z.uuid(), closed: z.literal(false) }),
  z.strictObject({
    request_id: z.uuid(),
    closed: z.literal(true),
    closed_at: instant,
    erase_after: instant,
    erased_at: instant.nullable(),
    notice_ends_on: z.iso.date(),
    paid_until: instant.nullable(),
    credit_required: z.boolean(),
    lines: z.array(creditLine).max(500),
    suggested_cents: z.number().int().nonnegative(),
    refunds: z
      .array(
        z.strictObject({
          id: z.uuid(),
          payment_id: z.uuid(),
          amount_cents: z.number().int().positive(),
          status: z.string().max(40),
          requested_at: instant,
        })
      )
      .max(100),
    decision: z
      .strictObject({
        decision: z.enum(["credited", "none_due"]),
        refund_id: z.uuid().nullable(),
        reason: z.string().max(500).nullable(),
        decided_at: instant,
      })
      .nullable(),
  }),
]);
export type ClosureCredit = z.infer<typeof closureCredit>;

/** Staff words for a database refusal of the deletion tools. */
function deletionRefusal(error: { code?: string; details?: string | null } | null) {
  if (!error) return;
  if (hasDatabaseReason(error, "credit_reason_required"))
    throw new FoundationStaffCommandError(422, "Give a reason of 5 to 500 characters.");
  if (hasDatabaseReason(error, "credit_refund_invalid"))
    throw new FoundationStaffCommandError(
      422,
      "Choose a section 14 refund of this account recorded after it closed."
    );
  if (hasDatabaseReason(error, "account_erased"))
    throw new FoundationStaffCommandError(409, "The account was already erased.");
  if (hasDatabaseReason(error, "staff_account"))
    throw new FoundationStaffCommandError(409, "End the staff roles of this account first.");
  if (hasDatabaseReason(error, "deletion_request_required"))
    throw new FoundationStaffCommandError(
      409,
      "Verify the identity and approve the request first."
    );
  if (hasDatabaseReason(error, "staff_review_required", "staff_same_identity"))
    throw new FoundationStaffCommandError(
      403,
      "A different staff member with an accepted ID review must record this."
    );
}

export async function readStaffErasure(api: FoundationAuthenticatedApi, requestId: string) {
  return settleStaffCommand(
    api.rpc("get_account_erasure", { p_request: requestId }, { get: false }),
    staffErasure
  );
}

/** The paid lines and suggested credit; null when the caller may not read
 * payments (governors), so the card says an administrator records it. */
export async function readClosureCredit(
  api: FoundationAuthenticatedApi,
  requestId: string
): Promise<ClosureCredit | null> {
  const result = await api.rpc(
    "get_account_closure_credit",
    { p_request: requestId },
    {
      get: false,
    }
  );
  if (result.error?.code === "42501" && hasDatabaseMessage(result.error, "capabilityNotGranted"))
    return null;
  return settleStaffCommand(Promise.resolve(result), closureCredit);
}

/** Erase account: closes the account now; the erasure runs after 30 days. */
export async function orderAccountErasure(
  api: FoundationAuthenticatedApi,
  input: { requestId: string; revision: number }
) {
  const result = await api.rpc(
    "fulfil_account_deletion",
    { p_request: input.requestId, p_revision: input.revision },
    { get: false }
  );
  deletionRefusal(result.error);
  return settleStaffCommand(Promise.resolve(result), staffErasure);
}

export async function recordClosureCredit(
  api: FoundationAuthenticatedApi,
  input: { requestId: string } & (
    | { decision: "credited"; refundId: string; reason?: string }
    | { decision: "none_due"; reason: string }
  )
) {
  const result = await api.rpc(
    "record_account_closure_credit",
    {
      p_request: input.requestId,
      p_decision: input.decision,
      ...(input.decision === "credited" ? { p_refund_id: input.refundId } : {}),
      // A credit below the suggested one needs a reason too.
      ...(input.reason ? { p_reason: input.reason } : {}),
    },
    { get: false }
  );
  deletionRefusal(result.error);
  return settleStaffCommand(
    Promise.resolve(result),
    z.strictObject({
      request_id: z.uuid(),
      decision: z.enum(["credited", "none_due"]),
      refund_id: z.uuid().nullable(),
      decided_at: instant,
    })
  );
}

/** The request body of POST /api/admin/dsar/deletion. */
export const staffDeletionRequest = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("erase"),
    requestId: z.uuid(),
    revision: z.number().int().min(1).max(2147483646),
    confirmation: z.literal("ERASE"),
  }),
  z.strictObject({
    action: z.literal("credited"),
    requestId: z.uuid(),
    refundId: z.uuid(),
    reason: z.string().trim().min(5).max(500).optional(),
  }),
  z.strictObject({
    action: z.literal("none_due"),
    requestId: z.uuid(),
    reason: z.string().trim().min(5).max(500),
  }),
]);
