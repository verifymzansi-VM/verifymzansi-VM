import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import type { FoundationPublicApi } from "@/lib/foundation/public-api";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import type { FoundationAuthenticatedApi } from "@/lib/foundation/authenticated-api";
import { FoundationOrganisationError } from "@/lib/foundation/organisations";
import { createLogger } from "@/lib/utils/logger";
import { logRequestFailure } from "@/lib/utils/request-failure";
import { checkPublicReadLimit } from "@/lib/utils/rate-limit";
import { withPublicApiEdgeCache } from "@/lib/cache/public-api-edge-cache";
import {
  foundationNoStore,
  handleFoundationOwnerRoute,
  type FoundationRefusal,
} from "@/lib/foundation/owner-route";

const log = createLogger("FoundationOrganisations");
const refusals: Record<FoundationOrganisationError["reason"], [number, string]> = {
  invalid: [400, "Check the details and try again"],
  not_found: [404, "Not found"],
  conflict: [409, "This has changed or is already done; reload and try again"],
  forbidden: [403, "You don't have access to this organisation"],
  verification_required: [403, "Finish your ID review first"],
  self_approval: [403, "Another administrator must decide on your own business"],
  invite_invalid: [409, "This invitation link is no longer valid"],
  limited: [429, "Too many requests; try again later"],
  unavailable: [503, "Organisations are temporarily unavailable"],
};
function organisationRefusal(error: unknown): FoundationRefusal | null {
  if (!(error instanceof FoundationOrganisationError)) return null;
  const [status, message] = refusals[error.reason];
  return { status, error: message, reason: error.reason };
}

/** Signed-in organisation route; see handleFoundationOwnerRoute. Accepting an
 * invitation also hands the command the verified caller, for the security log. */
export function handleOrganisationRoute<T>(
  request: NextRequest,
  action:
    | "organisation:read"
    | "organisation:apply"
    | "organisation:manage"
    | "organisation:invite"
    | "partner:attribution"
    | "partner:agreement"
    | "organisation:contact",
  mutate: boolean,
  command: (
    api: FoundationAuthenticatedApi,
    input: unknown,
    caller?: { accountId: string }
  ) => Promise<T>,
  includeAccountId = false
) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action,
    mutate,
    unavailableMessage: "Organisations are temporarily unavailable",
    signInMessage: "Sign in to continue",
    command,
    refusal: organisationRefusal,
    includeAccountId,
    requireCaller: action === "organisation:invite" || action === "organisation:contact",
    accountLimit: action === "organisation:contact",
    maxBytes: action === "organisation:manage" ? 32768 : 8192,
  });
}

/** Public read: local rate limit per browser/address, no session, no cookies. */
export async function handlePublicOrganisationRead<T>(
  request: NextRequest,
  read: (api: FoundationPublicApi) => Promise<T>
) {
  let api: FoundationPublicApi | undefined;
  try {
    const limit = checkPublicReadLimit(request, "organisation:public", 120);
    if (limit.limited)
      return NextResponse.json(
        { error: "Too many requests; try again shortly" },
        {
          status: 429,
          headers: { ...foundationNoStore, "Retry-After": String(limit.retryAfter ?? 60) },
        }
      );
    return await withPublicApiEdgeCache(request, async () => {
      api = foundationServerPublicApi();
      const result = await read(api);
      return NextResponse.json(result, {
        headers: { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300" },
      });
    });
  } catch (error) {
    const known = organisationRefusal(error);
    if (known && known.status !== 503)
      return NextResponse.json(
        { error: known.error, reason: known.reason },
        { status: known.status, headers: foundationNoStore }
      );
    const reference = logRequestFailure(log, "Foundation organisation read failed", {
      request,
      error,
      api,
      action: "organisation:public",
    });
    return NextResponse.json(
      { error: "Organisations are temporarily unavailable", reference },
      { status: 503, headers: foundationNoStore }
    );
  }
}
