import "server-only";
import { readFoundationServerSession } from "./server-session";
import { readFrontendEnforcement } from "./enforcement";
import { readMyFrontendStaffClaims } from "./staff-claims-server";
import { readNativeAreaActivity } from "./area-activity-server";
import { FoundationStaffCommandError } from "./staff-command";
import { FoundationStaffReadError } from "./staff-read";
import { readStaffTasks } from "./staff-tasks";
import {
  countWaitingEscalations,
  readOpenAppeals,
  readOperationsHealth,
  readPrivacyQueue,
  readStaffRoles,
} from "./staff-waiting-reads";
import type { StaffDashboard } from "../services/staff-dashboard";

/**
 * The staff home's summary cards, built from the same foundation reads the
 * pages behind them use. Every read is separate and runs in parallel; one that
 * fails leaves only its own figures out (they show as "Unavailable"), never as
 * zero. Only bounded, count-bearing reads are used;
 * the staff per role, escalations and expiring proposals are the staff home
 * read's own counts (20261130230100_staff_tools_and_closure_credit.sql).
 */

/** Why an account's deletion is kept back on purpose (internal.account_erasure_hold).
 * The other reasons end with a piece of work, such as an open report or refund. */
const DELIBERATE_HOLDS = new Set(["legal_hold", "fraud_hold", "content_hold", "request_rejected"]);

type Staff = {
  role: "moderator" | "governor" | "admin";
  counts: { decisions: number; escalations_open: number; decisions_expiring_24h: number };
  platform: { staff_by_role: { moderator: number; governor: number; admin: number } } | null;
};
type Summary = Pick<
  StaffDashboard,
  | "shift"
  | "decisions"
  | "restrictions"
  | "dsar"
  | "platform"
  | "retention"
  | "tasks"
  | "needs_reverify"
>;

/** A read refused because the staff member's authenticator code is too old. */
function needsReverify(result: PromiseSettledResult<unknown>): boolean {
  return (
    result.status === "rejected" &&
    (result.reason instanceof FoundationStaffCommandError ||
      result.reason instanceof FoundationStaffReadError) &&
    result.reason.mfaRequired
  );
}

function value<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

export async function readStaffHomeSummary(actorId: string, current: Staff): Promise<Summary> {
  const { api, user, account } = await readFoundationServerSession();
  if (user.id !== actorId) throw new Error("Staff overview account changed");
  const isAdmin = current.role === "admin";
  const isModerator = current.role === "moderator";
  const idle = Promise.resolve(null);

  const [claims, today, enforcement, privacy, appeals, roles, health, tasks, escalated] =
    await Promise.allSettled([
      readMyFrontendStaffClaims(actorId),
      readNativeAreaActivity(undefined, 1),
      isModerator ? idle : readFrontendEnforcement(api, actorId),
      isModerator ? idle : readPrivacyQueue(actorId),
      isModerator ? idle : readOpenAppeals(actorId),
      isModerator ? idle : readStaffRoles(actorId),
      isAdmin ? readOperationsHealth() : idle,
      // By capability, not role: a figure the viewer may not see is never asked for.
      readStaffTasks(api, actorId, account.staff?.assigned_capabilities ?? []),
      isModerator ? idle : countWaitingEscalations(current.counts.decisions),
    ]);

  const reverify = [claims, today, enforcement, privacy, appeals, roles, health, escalated].some(
    needsReverify
  );
  const claimsRead = value(claims);
  const todayRead = value(today);
  const tasksRead = value(tasks);
  const summary: Summary = {
    ...(reverify ? { needs_reverify: true } : {}),
    shift:
      claimsRead && todayRead
        ? {
            claims: claimsRead.items
              .filter((c) => c.mine)
              .map((c) => ({
                item_type: c.item_type,
                item_id: c.id,
                queue: c.queue,
                expires_at: c.expires_at,
              })),
            escalations_open: current.counts.escalations_open,
            actions_today: Object.values(todayRead.today).reduce((a, b) => a + b, 0),
          }
        : null,
    ...(tasksRead ? { tasks: tasksRead } : {}),
  };
  if (isModerator) return summary;

  const appealsRead = value(appeals);
  const rolesRead = value(roles);
  summary.decisions = {
    escalated: value(escalated),
    expiring_24h: current.counts.decisions_expiring_24h,
    oldest_at: null,
    ...(appealsRead
      ? {
          appeals_open: appealsRead.total,
          appeals_oldest_at:
            appealsRead.total === appealsRead.items.length && appealsRead.items.length > 0
              ? appealsRead.items.map((a) => a.created_at).sort()[0]
              : null,
        }
      : {}),
    ...(rolesRead ? { role_changes_pending: rolesRead.pending.length } : {}),
  };
  const enforcementRead = value(enforcement);
  summary.restrictions = enforcementRead && {
    suspensions: enforcementRead.suspensions,
    bans: enforcementRead.bans,
    emergency: enforcementRead.emergency,
  };
  const privacyRead = value(privacy);
  summary.dsar = privacyRead && {
    open: privacyRead.total,
    overdue: privacyRead.overdue,
    due_7d: privacyRead.due_soon,
    next_due_at: null,
    ...(privacyRead.total <= privacyRead.items.length
      ? { unassigned: privacyRead.items.filter((r) => !r.assigned_to).length }
      : {}),
  };
  if (!isAdmin) return summary;

  const healthRead = value(health);
  summary.platform =
    healthRead && current.platform
      ? {
          incidents_open: healthRead.incidents.open,
          incidents_critical: healthRead.incidents.items.filter((i) => i.level === "critical")
            .length,
          jobs_dead: healthRead.jobs.filter((j) => j.late).length,
          jobs_waiting: healthRead.emails.waiting,
          emails_stuck: healthRead.emails.stuck,
          notices_stuck: healthRead.notices.stuck,
          expiry_last_run:
            healthRead.jobs.find((j) => j.job === "post_lifecycle")?.last_run_at ?? null,
          staff: {
            moderator: current.platform.staff_by_role.moderator,
            governance_controller: current.platform.staff_by_role.governor,
            admin: current.platform.staff_by_role.admin,
          },
        }
      : null;
  summary.retention = healthRead && {
    evidence_overdue: healthRead.deletions.evidence_overdue,
    deletions_stuck: healthRead.deletions.accounts_blocked + healthRead.deletions.files_stuck,
    // Of the accounts listed (50 at most): any unlisted one stays in the work.
    deletions_held: healthRead.deletions.items.filter((item) => DELIBERATE_HOLDS.has(item.reason))
      .length,
    legal_holds: healthRead.deletions.legal_holds,
  };
  return summary;
}
