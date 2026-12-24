/**
 * What an open staff page asks before it refreshes itself in the background
 * (admin-realtime-refresh.tsx). This only decides whether to ask for the page
 * again: the page and the database check every request in full, whatever is
 * decided here.
 */

import { unaskedRequest } from "@/lib/admin/unasked-request";
import type { StaffRole } from "@/types/enums";

export const REFRESH_CHECK_PATH = "/api/admin/refresh-check";

/** The answer of GET /api/admin/refresh-check. */
export interface RefreshCheck {
  role: StaffRole;
  /** The authenticator code is from the last 15 minutes, with time to spare. */
  recentCode: boolean;
}

/**
 * Pages that open with any code from the last 12 hours. Every other page,
 * a new one included, counts as needing a code from the last 15 minutes: a
 * page missing here only shows its message early, never moves the person.
 * e2e/foundation/staff-background-refresh.spec.ts opens every page in the
 * menu with an older code and fails when this list is wrong.
 */
const OPENS_WITH_OLDER_CODE = new Set<string>([
  "/admin/growth",
  "/admin/verification",
  "/admin/business-verification",
  "/admin/moderation",
  "/admin/reports",
  "/admin/support",
  "/admin/mzansi-market",
  "/admin/businesses",
  "/admin/tourism-events",
  "/admin/social-sharing",
  "/admin/accounts",
  "/admin/payments",
  "/admin/packages",
  "/admin/house-slots",
  "/admin/dsar/new",
  "/admin/free-credits",
  "/admin/member-invitations",
]);
/** Their sub-pages that do too: one post's preview and one invoice. */
const OPENS_WITH_OLDER_CODE_UNDER = /^\/admin\/(moderation\/preview|payments\/invoices)\/[^/]+$/;

export function needsRecentCode(pathname: string, role: StaffRole): boolean {
  // Home shows a moderator their own shift only; the others see decisions.
  if (pathname === "/admin") return role !== "moderator";
  return !OPENS_WITH_OLDER_CODE.has(pathname) && !OPENS_WITH_OLDER_CODE_UNDER.test(pathname);
}

/**
 * - refresh: the page would open now.
 * - confirm: it needs a newer authenticator code first.
 * - signed-out, no-access: staff access has ended, or is no longer the role
 *   the page was opened with, so the page may not open for them any more.
 * - skip: no usable answer (busy, offline); try again at the next refresh.
 */
export type RefreshAnswer = "refresh" | "confirm" | "signed-out" | "no-access" | "skip";

const ASK_TIMEOUT_MS = 10_000;
/** Refusals that a code answers; staff access itself has not ended. */
const NEEDS_CODE = new Set<unknown>(["mfa_required", "step_up_required", "second_step_required"]);

export async function askRefreshCheck(pathname: string, role: StaffRole): Promise<RefreshAnswer> {
  try {
    const response = await fetch(REFRESH_CHECK_PATH, {
      ...unaskedRequest,
      cache: "no-store",
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (![200, 401, 403].includes(response.status)) return "skip";
    const body = (await response.json()) as Partial<RefreshCheck> & { code?: unknown };
    if (response.status === 401) return "signed-out";
    if (response.status === 403) return NEEDS_CODE.has(body.code) ? "confirm" : "no-access";
    if (typeof body.recentCode !== "boolean" || !body.role) return "skip";
    if (body.role !== role) return "no-access";
    return body.recentCode || !needsRecentCode(pathname, role) ? "refresh" : "confirm";
  } catch {
    return "skip";
  }
}
