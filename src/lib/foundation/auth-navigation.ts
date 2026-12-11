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

let leavingPage = false;

/**
 * Loads `href` as a full page and marks this page as being left, so the
 * header's account check (useAuth) does not send the member somewhere else
 * on the way out. For a step that changes what the account owes, such as
 * becoming an organisation administrator (which needs an authenticator app):
 * the server then sends the member to the two-step page with `href` as the
 * page to return to.
 *
 * The mark is cleared when this page is shown again (the browser's Back
 * button restoring it from its page cache), so the restored page asks for
 * the second step as usual.
 */
export function leavePageFor(href: string): void {
  leavingPage = true;
  window.addEventListener(
    "pageshow",
    () => {
      leavingPage = false;
    },
    { once: true }
  );
  window.location.assign(href);
}

/** Whether this page is being left for another (leavePageFor). */
export function isLeavingPage(): boolean {
  return leavingPage;
}
