import "server-only";
import { cache } from "react";
import { z } from "zod";
import { readFoundationServerSession } from "./server-session";
import { readFrontendSupportMetrics } from "./support-inbox";

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: true });
const oldest = instant.nullable();
const pendingQueue = z.strictObject({ pending: count, oldest_at: oldest, claimed: count });
const foundationStaffDashboardSchema = z
  .strictObject({
    version: z.literal(1),
    role: z.enum(["moderator", "governor", "admin"]),
    generated_at: instant,
    counts: z.strictObject({
      reports: count,
      content: count,
      kyc: count,
      business_kyc: count,
      decisions: count,
      // 20261130230100_staff_tools_and_closure_credit.sql (finding #413).
      escalations_open: count,
      decisions_expiring_24h: count,
    }),
    claims: z
      .array(
        z.strictObject({
          subject_id: z.uuid(),
          kind: z.enum(["content", "report", "identity"]),
          expires_at: instant,
        })
      )
      .max(40),
    platform: z
      .strictObject({
        jobs_waiting: count,
        cost_alarms: count,
        active_staff: count,
        staff_by_role: z.strictObject({ moderator: count, governor: count, admin: count }),
      })
      .nullable(),
    restored_queues: z
      .strictObject({
        reports: z.strictObject({
          open: count,
          oldest_at: oldest,
          breached: count,
          claimed: count,
        }),
        kyc: pendingQueue.extend({ high_risk: count }),
        content: pendingQueue,
        business_kyc: pendingQueue.extend({ breached: count }),
        support: z.null(),
      })
      .optional(),
  })
  .refine((value) => value.role === "admin" || value.platform === null);

/** React cache is request scoped. SQL rechecks live staff/TOTP authority; no
 * service-role client, actor parameter or editable profile metadata is used. */
export const readFoundationStaffDashboard = cache(async (actorId: string) => {
  const current = await readFoundationServerSession();
  if (current.user.id !== actorId) throw new Error("Staff overview account changed");
  const [{ data, error }, support] = await Promise.all([
    current.api.rpc("get_staff_dashboard", {}),
    readFrontendSupportMetrics(current.api, actorId).catch(() => null),
  ]);
  if (error) throw new Error("Staff overview is temporarily unavailable");
  const overview = foundationStaffDashboardSchema.parse(data);
  if (overview.role !== current.account.staff?.role)
    throw new Error("Staff overview authority changed");
  return { ...overview, support };
});
