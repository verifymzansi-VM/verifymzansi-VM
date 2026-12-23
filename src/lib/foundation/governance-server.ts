import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { FoundationStaffCommandError } from "./staff-command";
import { staffVerifyHref } from "../auth/staff-mfa-links";
import { readFoundationServerSession } from "./server-session";
import { readRestoredGovernance } from "./governance";
import { readWaitingEscalations } from "./staff-waiting-reads";
export const readRestoredGovernancePage = cache(async (limit = 50, id?: string) => {
  try {
    if (!id) return await readWaitingEscalations(limit);
    const current = await readFoundationServerSession();
    return await readRestoredGovernance(current.api, current.user.id, {
      limit,
      id,
      status: "all",
    });
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.mfaRequired)
      redirect(
        staffVerifyHref(
          "/staff/two-step?confirm=1",
          id ? `/admin/governance/escalations/${id}` : "/admin/governance/escalations"
        )
      );
    throw error;
  }
});
