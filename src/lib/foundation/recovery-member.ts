import "server-only";

import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { foundationAccountProfileSchema } from "./account-profile";
import { memberSecondStepOf } from "./error-reasons";

/**
 * Whether the account behind a reset link may go on, asked of the database:
 * - live: an active member with a live session;
 * - code: the same, but the account has an authenticator app whose code this
 *   session has not entered yet. The database asks for the code only after
 *   its account and session checks passed (internal.price_draft_actor), so
 *   such a member may see the reset page; the password changes only after
 *   the code. Both the verified session and the database must say so;
 * - refused: any other refusal (a closed or blocked account, an ended session);
 * - unavailable: no usable answer.
 */
export async function readRecoveryMember(caller: {
  api: Pick<FoundationAuthenticatedApi, "rpc">;
  authenticatorStepMissing: boolean;
}): Promise<"live" | "code" | "refused" | "unavailable"> {
  const { data, error } = await caller.api.rpc("get_my_profile", {}, { get: false });
  if (caller.authenticatorStepMissing && memberSecondStepOf(error) === "code") return "code";
  if (error) return error.code === "42501" ? "refused" : "unavailable";
  return foundationAccountProfileSchema.safeParse(data).success ? "live" : "unavailable";
}
