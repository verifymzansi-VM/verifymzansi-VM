import "server-only";

import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { foundationAccountProfileSchema } from "./account-profile";
import { memberSecondStepOf } from "./error-reasons";

/**
 * Whether the account behind a reset link may go on, asked of the database:
 * - live: an active member with a live session. This includes an account that
 *   must have an authenticator app but has not set one up: it has no code to
 *   enter yet, so it resets like any other member and is asked to set the app
 *   up at its next sign-in, before it can use its account;
 * - code: the same, but the account has an authenticator app whose code this
 *   session has not entered yet. Such a member may see the reset page; the
 *   password changes only after the code;
 * - refused: any other refusal (a closed or blocked account, an ended session);
 * - unavailable: no usable answer.
 *
 * The database asks for the second step only after its account and session
 * checks passed (internal.price_draft_actor). The verified session must agree
 * with it: a code is owed only by an account with a verified app, and the
 * setup only by one without.
 */
export async function readRecoveryMember(caller: {
  api: Pick<FoundationAuthenticatedApi, "rpc">;
  authenticatorStepMissing: boolean;
}): Promise<"live" | "code" | "refused" | "unavailable"> {
  const { data, error } = await caller.api.rpc("get_my_profile", {}, { get: false });
  const step = memberSecondStepOf(error);
  if (step === "code" && caller.authenticatorStepMissing) return "code";
  if (step === "setup" && !caller.authenticatorStepMissing) return "live";
  if (error) return error.code === "42501" ? "refused" : "unavailable";
  return foundationAccountProfileSchema.safeParse(data).success ? "live" : "unavailable";
}
