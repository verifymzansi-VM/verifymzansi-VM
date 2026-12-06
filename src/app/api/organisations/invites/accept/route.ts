import type { NextRequest } from "next/server";
import { handleOrganisationRoute } from "@/app/api/foundation/_lib/organisation-route";
import { acceptFoundationOrganisationInvite } from "@/lib/foundation/organisations";
import { recordSecurityEvent, securityContext } from "@/lib/security/security-events";

/**
 * POST /api/organisations/invites/accept
 * Accepts a sponsor administrator invitation for the signed-in member. The
 * database checks the link is unused and unexpired, that the member's email
 * matches the invitation and that their identity has been reviewed. The new
 * administrator goes to the security log (organisation.admin_changed).
 */
export async function POST(request: NextRequest) {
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
      return {
        success: true,
        data: { organisationSlug: data.organisation_slug, role: data.role },
      };
    }
  );
}
