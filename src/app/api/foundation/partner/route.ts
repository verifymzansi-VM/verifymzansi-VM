import type { NextRequest } from "next/server";
import {
  acceptFoundationPartnerAgreement,
  readFoundationPartnerDashboard,
} from "@/lib/foundation/partners";
import { handleOrganisationRoute } from "../_lib/organisation-route";

/** The caller's partner summary (null when not a partner); never who they referred. */
export function GET(request: NextRequest) {
  return handleOrganisationRoute(request, "organisation:read", false, (api) =>
    readFoundationPartnerDashboard(api)
  );
}

/** The partner accepts the partner agreement with their typed full name. */
export function POST(request: NextRequest) {
  return handleOrganisationRoute(
    request,
    "partner:agreement",
    true,
    acceptFoundationPartnerAgreement
  );
}
