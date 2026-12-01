/**
 * Admin query helpers — shared data-fetching for admin pages. Queue,
 * activity and report reads come from the foundation staff commands.
 */

import type { MarketplaceArea } from "@/types/enums";
import type { NativeIdentityScope } from "@/lib/admin/native-identity-review";
import type { ReportItem } from "@/lib/admin/report-item";

// ── Types ────────────────────────────────────────────────────

export interface PendingVerification {
  claim_case_id?: string;
  foundation?: NativeIdentityScope;
  id: string;
  user_id: string;
  step_type: string;
  status: string;
  created_at: string;
  updated_at?: string | null;
  risk_level: string | null;
  risk_score: number | null;
  auto_status: string | null;
  reviewed_at: string | null;
  account_display_name?: string | null;
  account_verification_status?: string | null;
  /** @deprecated Use account_display_name */
  /** @deprecated Use account_verification_status */
}

export interface PendingVerificationGroup {
  user_id: string;
  account_display_name: string;
  account_verification_status?: string | null;
  latest_created_at: string;
  pending_step_count: number;
  primary_step_id: string;
  primary_step_type: string;
  steps: PendingVerification[];
}

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  /** The staff member's short public name, when known. */
  actor_name?: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  /** The post's title or the account's short name, when known. */
  target_label?: string | null;
  area: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  reason?: string | null;
  previous_value?: unknown;
  new_value?: unknown;
}

// ── Queries ──────────────────────────────────────────────────

/** How many identity checks are waiting in total, whatever is shown. */
export async function countPendingVerifications(): Promise<number> {
  const { readRestoredStaffVerificationQueue } =
    await import("@/lib/foundation/staff-verification-server");
  return (await readRestoredStaffVerificationQueue()).total;
}

export async function getPendingVerificationGroups(
  limit = 50,
  options: { includeIds?: string[] } = {}
): Promise<PendingVerificationGroup[]> {
  const { readRestoredStaffVerificationQueue } =
    await import("@/lib/foundation/staff-verification-server");
  return (
    await readRestoredStaffVerificationQueue(
      Math.min(limit, 100),
      JSON.stringify(options.includeIds ?? [])
    )
  ).groups;
}

/** Get recent audit log entries */
export async function getRecentActivity(limit = 20, area?: string): Promise<AuditLogEntry[]> {
  const { readNativeAreaActivity } = await import("@/lib/foundation/area-activity-server");
  return (await readNativeAreaActivity(area, limit)).items;
}

/**
 * Open and in-progress reports for an area, oldest first. Filtered in the
 * database (`reports.area` is required), so a busy area never hides another
 * area's reports behind a shared limit. Throws when the read fails.
 */
export async function getAreaReports(area: MarketplaceArea) {
  const { readNativeProgramReports } = await import("@/lib/foundation/area-activity-server");
  return (await readNativeProgramReports(area)).open;
}

// getSiteVisitStats has no foundation read yet: it still uses the retired
// service client, which reaches no tables in production, so its panel shows its
// unavailable state.

/**
 * Content pending moderation for an area, oldest first: the same foundation
 * queue the Moderation page reads, narrowed to the area. Market holds listings;
 * Business holds businesses; Tourism & Events holds events and tourism
 * businesses. A failed read throws, so the page says so instead of showing an
 * empty queue.
 */
export async function getPendingContent(area: MarketplaceArea) {
  const { readFoundationServerSession } = await import("@/lib/foundation/server-session");
  const { readStaffModerationQueue } = await import("@/lib/foundation/staff-moderation-queue");
  const { foundationArea } = await import("@/lib/foundation/areas");
  const { api, user } = await readFoundationServerSession();
  const { allItems } = await readStaffModerationQueue(api, user.id, foundationArea(area));
  return allItems.filter((item) => item.area === area);
}

export type DashboardReport = ReportItem;

// ── Verification funnel & extended platform stats ─────────────

/** Count moderation actions taken today, grouped by action type */
export async function getActionsToday(area?: string): Promise<Record<string, number>> {
  const { readNativeAreaActivity } = await import("@/lib/foundation/area-activity-server");
  return (await readNativeAreaActivity(area)).today;
}
