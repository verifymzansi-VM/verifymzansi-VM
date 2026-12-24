import "server-only";
import { cache } from "react";
import { readRestoredGovernance } from "./governance";
import { readFrontendAppeals } from "./member-appeals";
import { readStaffOperationsHealth } from "./operations-health";
import { readStaffOzowRefunds } from "./ozow-refunds";
import { readFrontendPrivacyQueue } from "./privacy-requests";
import { readFoundationServerSession } from "./server-session";
import { readRestoredStaffRoles } from "./staff-role-review";

/**
 * The staff lists that the menu badges, the staff home and the lists' own
 * pages all read. Each is read once per request however many of them ask, so a
 * badge costs its own page nothing and always shows the same figure as it.
 * Refusals (such as an authenticator code that is too old) reach every caller.
 */

const privacyQueue = cache(async (actorId: string, view: string, page: number) =>
  readFrontendPrivacyQueue((await readFoundationServerSession()).api, actorId, view, page)
);

const staffRoles = cache(async (actorId: string, page: number, filter: string | undefined) =>
  readRestoredStaffRoles((await readFoundationServerSession()).api, actorId, page, filter)
);

/** Appeals nobody has decided yet: all of them counted, the oldest 50 listed. */
export const readOpenAppeals = cache(async (actorId: string) =>
  readFrontendAppeals((await readFoundationServerSession()).api, actorId)
);

/** Data requests; by default the open ones. The overdue count covers every open request. */
export function readPrivacyQueue(actorId: string, view = "open", page = 1) {
  return privacyQueue(actorId, view, page);
}

/** The staff roster and the role changes waiting for approval. */
export function readStaffRoles(actorId: string, page = 1, filter?: string) {
  // Always three arguments: cache() treats a missing one as a different call.
  return staffRoles(actorId, page, filter);
}

export const readOperationsHealth = cache(async () =>
  readStaffOperationsHealth((await readFoundationServerSession()).api)
);

/** Ozow refunds that failed, came back or are stuck, as the payments page lists them. */
export const readRefundsNeedingStaff = cache(
  async () => (await readStaffOzowRefunds((await readFoundationServerSession()).api, [])).attention
);

/** The escalations waiting for a decision, newest first; lapsed proposals are left out. */
export const readWaitingEscalations = cache(async (limit: number) => {
  const { api, user } = await readFoundationServerSession();
  return readRestoredGovernance(api, user.id, { limit });
});

/** How many escalations their page lists. The overview's own figure still
 * includes proposals that lapsed, so it only settles that there are none. */
export async function countWaitingEscalations(proposed: number): Promise<number> {
  return proposed === 0 ? 0 : (await readWaitingEscalations(50)).length;
}
