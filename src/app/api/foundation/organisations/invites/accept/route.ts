import type { NextRequest } from "next/server";
import { acceptFoundationOrganisationInvite } from "@/lib/foundation/organisations";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";
import { handleOrganisationRoute } from "../../../_lib/organisation-route";

/** Accept an administrator invitation: { token }. SQL checks the invited
 * address, verified identity, expiry and the administrator limit. The new
 * administrator goes to the security log (organisation.admin_changed). */
export function POST(request: NextRequest) {
  return handleOrganisationRoute(
    request,
    "organisation:invite",
    true,
    async (api, body, caller) => {
      const data = await acceptFoundationOrganisationInvite(api, body);
      recordSecurityEvent({
        event: "organisation.admin_changed",
        accountId: caller?.accountId,
        targetAccountId: caller?.accountId,
        reason: `invite_accepted_${data.role}`,
        ...securityContext(request),
      });
      return data;
    }
  );
}
