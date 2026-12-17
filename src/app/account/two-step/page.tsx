import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/shared/brand-logo";
import { TwoStepClient } from "@/components/auth/two-step-client";
import { FoundationSessionError, readFoundationRequestCaller } from "@/lib/foundation/request-api";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { memberTwoStepHref } from "@/lib/foundation/auth-navigation";
import { sanitizeReturnUrl } from "@/lib/utils/navigation";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";

export const metadata = {
  title: "Two-step sign-in",
  robots: { index: false, follow: false },
};

/** Where the page returns to: a page on this site, or the dashboard. Only a
 * single string is taken; anything else falls back to the dashboard. */
function memberReturnPath(value: unknown): string {
  if (typeof value !== "string") return "/dashboard";
  const next = sanitizeReturnUrl(value);
  return next === "/" ? "/dashboard" : next;
}

/** GoTrue's user carries its factors; a verified TOTP one means the code step.
 * Its id lets the code box show at once, without a second read in the browser. */
function verifiedAuthenticator(user: { factors?: unknown }): { id: string | null } | null {
  if (!Array.isArray(user.factors)) return null;
  const factor = user.factors.find(
    (one: unknown) =>
      !!one &&
      typeof one === "object" &&
      (one as Record<string, unknown>).factor_type === "totp" &&
      (one as Record<string, unknown>).status === "verified"
  ) as Record<string, unknown> | undefined;
  if (!factor) return null;
  return { id: typeof factor.id === "string" && factor.id ? factor.id : null };
}

/**
 * Members set up an authenticator app, or enter its code after signing in.
 * The page gate sends people here when the database asks for the second step
 * (setup=1 when the account must have an app). It reads the Auth user only,
 * never the account details: that read is the one the database refuses.
 */
export default async function MemberTwoStepPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; setup?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = memberReturnPath(params.next);
  const required = params.setup === "1";
  let user: { factors?: unknown };
  try {
    const store = await cookies();
    ({ user } = await readFoundationRequestCaller(readFoundationRuntimeConnection(), {
      getAll: () => store.getAll(),
    }));
  } catch (error) {
    if (error instanceof FoundationSessionError && error.status === 401)
      redirect(
        `/login?returnUrl=${encodeURIComponent(memberTwoStepHref(required ? "setup" : "code", next))}`
      );
    redirect("/error?reason=unavailable");
  }
  const authenticator = verifiedAuthenticator(user);
  const enrolled = authenticator !== null;

  return (
    <main id="main-content" className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-6">
        <BrandLogo size="sm" />
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold">Two-step sign-in</h1>
          <p className="text-sm text-muted-foreground">
            {enrolled
              ? "Enter the code from your authenticator app."
              : required
                ? "Your account needs an authenticator app."
                : "Ask for a code from an authenticator app when you sign in."}
          </p>
        </div>

        <TwoStepClient next={next} verifiedFactorId={authenticator?.id} />

        {enrolled && (
          <p className="text-sm text-muted-foreground">
            Lost your authenticator app? Email{" "}
            <a
              href={`mailto:${SUPPORT_CONTACT_EMAIL}`}
              className="rounded-sm font-medium text-link underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {SUPPORT_CONTACT_EMAIL}
            </a>{" "}
            and we will help you get back in.
          </p>
        )}

        {!enrolled && !required && (
          <Link href={next} className="inline-block text-sm underline">
            Not now
          </Link>
        )}
      </div>
    </main>
  );
}
