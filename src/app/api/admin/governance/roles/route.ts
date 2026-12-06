import type { NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";
import { checkSensitiveActionRateLimit } from "@/lib/utils/rate-limit";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";
import {
  FoundationStaffCommandError,
  settleStaffCommand,
  staffCommandRefusal,
} from "@/lib/foundation/staff-command";

const log = createLogger("GovernanceRoles");

const reasonSchema = z.string().trim().min(5).max(500);
const noteSchema = z.string().trim().max(500).optional();

const roleChangeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("propose"),
    targetEmail: z.string().trim().email().max(254),
    newRole: z.enum(["moderator", "governance_controller", "admin", "member"]),
    reason: reasonSchema,
  }),
  z.object({
    action: z.literal("approve"),
    decisionId: z.string().uuid(),
    payloadVersion: z.number().int().min(1),
    note: noteSchema,
  }),
  z.object({
    action: z.literal("reject"),
    decisionId: z.string().uuid(),
    note: noteSchema,
  }),
]);

/**
 * POST /api/admin/governance/roles
 *
 * Propose, approve or reject a staff role change. Policy is enforced in the
 * database (internal.propose_frontend_staff_role and
 * internal.review_frontend_staff_role): a promotion, lowering an admin, and a
 * governor's proposal to remove a moderator wait for another staff member's
 * approval (an admin's; a governor may also approve making a member a
 * moderator); an admin lowers a moderator or governor at once; nobody changes
 * their own role or approves their own proposal.
 *
 * Every action needs a second factor verified in the last 15 minutes. A change
 * that takes effect goes to the security log (staff.role_changed: who made it,
 * the decision row and, for a proposal, a fingerprint of the person's email).
 */
export async function POST(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request: request,
    log,
    action: "admin:role:review",
    mutate: true,
    requireCaller: true,
    signInMessage: "Sign in to manage staff roles",
    unavailableMessage: "The role change could not be confirmed. Reload the roster.",
    refusal: staffCommandRefusal,
    command: async (api, input, caller) => {
      if (!caller) throw new Error("Verified role reviewer required");
      const body = roleChangeSchema.parse(input);
      const limit = await checkSensitiveActionRateLimit(caller.accountId, "admin:role:assign", 5);
      if (limit.degraded || limit.limited)
        throw new FoundationStaffCommandError(
          limit.degraded ? 503 : 429,
          "Role changes are temporarily limited. Try again shortly."
        );
      const rpc =
        body.action === "propose"
          ? await api.rpc(
              "propose_frontend_staff_role",
              {
                p_email: body.targetEmail,
                p_role: body.newRole === "governance_controller" ? "governor" : body.newRole,
                p_reason: body.reason,
              },
              { get: false }
            )
          : await api.rpc(
              "review_frontend_staff_role",
              {
                p_decision: body.decisionId,
                p_action: body.action,
                ...(body.action === "approve" ? { p_version: body.payloadVersion } : {}),
                ...(body.note ? { p_note: body.note } : {}),
              },
              { get: false }
            );
      if (rpc.error?.code === "PT404")
        throw new FoundationStaffCommandError(404, "The account or role change was not found.");
      if (rpc.error?.code === "23514")
        throw new FoundationStaffCommandError(
          409,
          "The last active administrator cannot be removed."
        );
      if (rpc.error?.message === "owner-approved administrator invitation required")
        throw new FoundationStaffCommandError(
          403,
          "Only an owner-approved account can become a full administrator."
        );
      const result = await settleStaffCommand(
        Promise.resolve(rpc),
        z
          .strictObject({
            id: body.action === "propose" ? z.uuid() : z.literal(body.decisionId),
            status: z.enum(["proposed", "applied", "rejected", "withdrawn"]),
          })
          .refine((r) =>
            body.action === "approve"
              ? r.status === "applied"
              : body.action === "propose"
                ? ["proposed", "applied"].includes(r.status)
                : ["rejected", "withdrawn"].includes(r.status)
          )
      );
      if (result.status === "applied")
        recordSecurityEvent({
          event: "staff.role_changed",
          accountId: caller.accountId,
          decisionId: result.id,
          email: body.action === "propose" ? body.targetEmail : null,
          reason: body.action === "propose" ? `to_${body.newRole}` : "approved",
          ...securityContext(request),
        });
      return { success: true, status: result.status, decisionId: result.id };
    },
  });
}
