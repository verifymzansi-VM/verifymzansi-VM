import type { NextRequest } from "next/server";
import { handleOrganisationRoute } from "@/app/api/foundation/_lib/organisation-route";
import { joinFoundationOrganisationByInvite } from "@/lib/foundation/organisations";

/**
 * POST /api/organisations/invites/join
 * The signed-in member answers an organisation's business invitation link:
 * their consent and the organisation's approval in one step. The database
 * checks the link is unused and unexpired, the member's own ID review, and
 * that they are not one of the organisation's administrators.
 */
export async function POST(request: NextRequest) {
  return handleOrganisationRoute(request, "organisation:apply", true, async (api, body) => {
    const data = await joinFoundationOrganisationByInvite(api, body);
    return { success: true, data: { organisationSlug: data.organisation_slug } };
  });
}
