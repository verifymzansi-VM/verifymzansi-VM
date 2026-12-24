import { cache } from "react";
import { createLogger } from "@/lib/utils/logger";
import type { NavBadge } from "@/lib/admin/nav";
import type { StaffRole } from "@/types/enums";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationStaffDashboard } from "@/lib/foundation/staff-dashboard";
import { readStaffHomeSummary } from "@/lib/foundation/staff-home-summary";
import {
  countWaitingEscalations,
  readOpenAppeals,
  readPrivacyQueue,
  readRefundsNeedingStaff,
  readStaffRoles,
} from "@/lib/foundation/staff-waiting-reads";

/**
 * The staff home and sidebar counts, read from the foundation staff
 * dashboard. A section that is missing is not for the viewer's
 * role; a section that is null could not be read and must show as
 * "Unavailable", never as zero.
 */

const log = createLogger("StaffDashboard");

type Count = number;
type Timestamp = string | null;

/** Work with no queue of its own, counted on the home (foundation/staff-tasks.ts). */
export type StaffTask =
  | "payments_not_delivered"
  | "refunds_to_approve"
  | "refunds_failed"
  | "payment_problems"
  | "transfers_to_confirm"
  | "transfers_expired"
  | "package_invoices"
  | "package_problems"
  | "registrations"
  | "partners_to_activate"
  | "partner_payouts"
  | "social_take_down";

export interface StaffDashboard {
  role: StaffRole;
  generated_at: string;
  queues: {
    reports: { open: Count; oldest_at: Timestamp; breached: Count; claimed: Count } | null;
    kyc: { pending: Count; oldest_at: Timestamp; high_risk: Count; claimed: Count } | null;
    content: { pending: Count; oldest_at: Timestamp; claimed: Count } | null;
    support: { new: Count; oldest_at: Timestamp } | null;
    /** Business verification cases waiting on staff. */
    business_kyc?: {
      pending: Count;
      oldest_at: Timestamp;
      breached: Count;
      claimed: Count;
    } | null;
  };
  /** A read was refused because the staff member needs to confirm their authenticator again. */
  needs_reverify?: boolean;
  shift?: {
    claims: Array<{
      item_type: string;
      item_id: string;
      queue: "reports" | "kyc" | "content" | "business_kyc";
      expires_at: string;
      renewals?: number;
    }>;
    escalations_open: Count;
    actions_today: Count;
  } | null;
  decisions?: {
    /** Null when the escalations could not be read. */
    escalated: Count | null;
    /** Not read yet; the escalations card then counts them together. */
    pending_approval?: Count;
    expiring_24h: Count;
    oldest_at: Timestamp;
    failed_executions?: Count;
    role_changes_pending?: Count;
    appeals_open?: Count;
    appeals_oldest_at?: Timestamp;
  } | null;
  restrictions?: { suspensions: Count; bans: Count; emergency: Count } | null;
  dsar?: {
    open: Count;
    overdue: Count;
    due_7d: Count;
    unassigned?: Count;
    next_due_at: Timestamp;
  } | null;
  oversight?: {
    window_days: number;
    appeals_resolved: Count;
    appeals_overturned: Count;
    decisions_made: Count;
    escalations: Count;
  } | null;
  platform?: {
    incidents_open: Count;
    incidents_critical: Count;
    jobs_dead: Count;
    jobs_waiting: Count;
    /** Emails, and privacy request notices, that keep failing to send. */
    emails_stuck?: Count;
    notices_stuck?: Count;
    expiry_last_run: Timestamp;
    staff: Record<StaffRole, Count>;
  } | null;
  retention?: {
    evidence_overdue: Count;
    deletions_stuck: Count;
    /** Those of them kept back on purpose, so nobody's work. */
    deletions_held?: Count;
    legal_holds: Count;
  } | null;
  /** Only the viewer's own kinds of work; null is one that could not be read. */
  tasks?: Partial<Record<StaffTask, Count | null>> | null;
}

/** A missing badge is not for the viewer; a null one could not be read. */
export type StaffNavCounts = Partial<Record<NavBadge, number | null>>;

/** The viewer's role home, or null if it could not be read at all. Deduplicated per request. */
export const getStaffDashboard = cache(async (actorId: string): Promise<StaffDashboard | null> => {
  try {
    const current = await readFoundationStaffDashboard(actorId);
    if (!current.restored_queues) throw new Error("Staff presentation contract unavailable");
    const summary = await readStaffHomeSummary(actorId, current).catch(() => ({
      shift: null,
      ...(current.role === "moderator" ? {} : { decisions: null }),
      ...(current.role === "admin" ? { platform: null } : {}),
    }));
    return {
      role: current.role === "governor" ? "governance_controller" : current.role,
      generated_at: current.generated_at,
      queues: { ...current.restored_queues, support: current.support ?? null },
      ...summary,
    };
  } catch {
    log.error("Staff dashboard read failed");
    return null;
  }
});

/** A badge whose read failed is unknown. That includes a read that wants a newer
 * authenticator code: a badge never sends anyone to confirm it, the page does. */
async function badge<T>(read: Promise<T>, count: (value: T) => number): Promise<number | null> {
  try {
    return count(await read);
  } catch {
    log.warn("Staff navigation count unavailable");
    return null;
  }
}

/**
 * Sidebar badge counts for the viewer's own capabilities. Every admin page
 * waits for these, so the reads run together and are shared with the pages.
 */
export const getStaffNavCounts = cache(async (actorId: string): Promise<StaffNavCounts> => {
  const session = await readFoundationServerSession().catch(() => null);
  const capabilities = session?.account.staff?.assigned_capabilities ?? [];
  const may = (capability: string) => capabilities.includes(capability);
  const reading = readFoundationStaffDashboard(actorId);
  const [overview, decisions, appeals, overdue, roleChanges, refunds] = await Promise.all([
    reading.catch(() => {
      log.warn("Staff navigation counts unavailable");
      return null;
    }),
    may("decision:approve")
      ? badge(
          reading.then((read) => countWaitingEscalations(read.counts.decisions)),
          (count) => count
        )
      : undefined,
    may("appeal:decide") ? badge(readOpenAppeals(actorId), (list) => list.total) : undefined,
    may("dsar:manage") ? badge(readPrivacyQueue(actorId), (list) => list.overdue) : undefined,
    may("role:review") ? badge(readStaffRoles(actorId), (list) => list.pending.length) : undefined,
    may("payments:view") ? badge(readRefundsNeedingStaff(), (list) => list.length) : undefined,
  ]);
  return {
    reports: overview?.counts.reports ?? null,
    kyc: overview?.counts.kyc ?? null,
    content: overview?.counts.content ?? null,
    business_kyc: overview?.counts.business_kyc ?? null,
    support: overview?.support?.new ?? null,
    ...(decisions === undefined ? {} : { decisions }),
    ...(appeals === undefined ? {} : { appeals }),
    ...(overdue === undefined ? {} : { dsar_overdue: overdue }),
    ...(roleChanges === undefined ? {} : { role_changes: roleChanges }),
    ...(refunds === undefined ? {} : { refunds }),
  };
});
