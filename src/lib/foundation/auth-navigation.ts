/** Existing account-completion route; the cutover must wire its data adapter. */
export const FOUNDATION_POST_SIGNUP_PATH = "/dashboard/complete-profile";

/** Where members set up or enter their authenticator app code. Not under the
 * account-context gate: the gate itself sends people here. */
export const MEMBER_TWO_STEP_PATH = "/account/two-step";

/** What the database asks of a member session: set up an authenticator app
 * ("setup") or enter its code ("code"). */
export type MemberSecondStep = "setup" | "code";

/** The member two-step page, returning to `next` (a path and query on this
 * site) afterwards. */
export function memberTwoStepHref(step: MemberSecondStep, next: string): string {
  const params = new URLSearchParams({ next });
  if (step === "setup") params.set("setup", "1");
  return `${MEMBER_TWO_STEP_PATH}?${params.toString()}`;
}
