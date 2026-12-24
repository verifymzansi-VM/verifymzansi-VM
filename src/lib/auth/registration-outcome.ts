/**
 * What the register page does once the server has accepted a sign-up.
 *
 * While sign-up is by invitation the server gives every address the same
 * answer (it never says who is invited). The sign-in page's "Check your
 * email" box says what happens next, so no toast repeats it there. An open
 * sign-up says "Almost done", never that an account or email exists: the
 * server gives the same answer when it could not create one.
 */
export function registrationOutcome(result: unknown): {
  redirect: string;
  toast: { title: string; description: string } | null;
} {
  const inviteOnly =
    typeof result === "object" &&
    result !== null &&
    (result as { inviteOnly?: unknown }).inviteOnly === true;
  if (inviteOnly) return { redirect: "/login?registered=invite", toast: null };
  return {
    redirect: "/login?registered=true",
    toast: {
      title: "Almost done",
      description: "Open the confirmation link in your email to finish signing up.",
    },
  };
}
