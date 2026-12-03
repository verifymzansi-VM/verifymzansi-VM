import type { NextRequest } from "next/server";
import { readFoundationOrganisationReport } from "@/lib/foundation/organisations";
import { handleOrganisationRoute } from "../../../../_lib/organisation-route";

type Context = { params: Promise<{ id: string }> };

/** Report version 1 of an organisation the caller administers: counts only. */
export async function GET(request: NextRequest, context: Context) {
  const { id } = await context.params;
  return handleOrganisationRoute(request, "organisation:read", false, (api) =>
    readFoundationOrganisationReport(api, { organisation_id: id })
  );
}
