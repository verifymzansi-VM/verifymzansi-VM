import { isUnaskedRequest } from "@/lib/admin/unasked-request";
import { getRestoredFoundationBrowserClient } from "@/lib/foundation/restored-browser-client";
import { privateRequest } from "@/lib/verification/private-request";
import { staffVerifyHref } from "./staff-mfa-links";

/** Preserve API error bodies while giving reviewers a safe re-verification path. */
export async function fetchStaffEvidence(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const path = typeof input === "string" ? input.split("?")[0] : "";
  const sensitiveRead =
    path === "/api/admin/verification/evidence" ||
    path === "/api/admin/verification/evidence/metadata" ||
    path === "/api/foundation/verification/evidence";
  return handleStaffEvidenceResponse(
    await fetch(input, { ...init, ...privateRequest }),
    sensitiveRead,
    isUnaskedRequest(init)
  );
}

/** True when an answer asks for a newer authenticator code. */
export function asksForNewerCode(code: unknown): boolean {
  return code === "mfa_required" || code === "step_up_required";
}

/** Also wraps the existing bounded/retrying evidence transport. An unasked
 * request (unasked-request.ts) gets its refusal back and moves nobody. */
export async function handleStaffEvidenceResponse(
  response: Response,
  sensitiveRead = false,
  unasked = false
): Promise<Response> {
  if (sensitiveRead && response.ok) {
    const actor = response.headers.get("X-VerifyMzansi-Actor");
    if (!actor) throw new Error("Evidence authorization could not be confirmed. Reload the queue.");
    const current = await getRestoredFoundationBrowserClient().auth.getUser();
    if (current.error || current.data.user?.id !== actor)
      throw new Error("Staff account changed. Reload this page before viewing evidence.");
  }
  if (unasked || response.status !== 403 || typeof window === "undefined") return response;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    if (asksForNewerCode(body.code)) {
      const verifyUrl =
        body.code === "step_up_required" ? "/staff/two-step?confirm=1" : "/staff/two-step";
      const next = window.location.pathname + window.location.search;
      // Use our fixed local destination, never an arbitrary URL in the payload.
      window.location.assign(staffVerifyHref(verifyUrl, next));
    }
  } catch {
    // A malformed/non-MFA denial retains the caller's ordinary error handling.
  }
  return response;
}
