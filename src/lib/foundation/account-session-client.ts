import { FoundationAccountContextError, parseFoundationAccountContext } from "./account-context";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";
import type { MemberSecondStep } from "./auth-navigation";

/** The second sign-in step a refused account read asks for (the
 * memberSecondStepRefusal body), or null for any other refusal. */
async function secondStepOf(response: Response): Promise<MemberSecondStep | null> {
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object") return null;
  const { code, redirectUrl } = body as { code?: unknown; redirectUrl?: unknown };
  if (code !== "second_step_required") return null;
  return typeof redirectUrl === "string" && /[?&]setup=1(&|$)/.test(redirectUrl) ? "setup" : "code";
}

/** Same-origin account view, without exposing a session token in JSON or
 * falling back to the legacy profile table. No client-side shared cache.
 */
export async function fetchFoundationAccountSession(fetcher: typeof fetch = createTimeoutFetch()) {
  try {
    const response = await fetcher("/api/foundation/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "application/json" },
    });
    if (response.status === 401) return null;
    if (response.status === 403)
      throw new FoundationAccountContextError("forbidden", await secondStepOf(response));
    if (!response.ok) throw new FoundationAccountContextError("unavailable");
    return parseFoundationAccountContext(await response.json());
  } catch (error) {
    if (error instanceof FoundationAccountContextError) throw error;
    throw new FoundationAccountContextError("unavailable");
  }
}
