import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { foundationServerPublicApi } from "./server-public";
import {
  MarketplaceQueryError,
  readRestoredCollection,
  type PublicCollection,
} from "./marketplace-read";
import { checkPublicReadLimit } from "../utils/rate-limit";
import { createLogger } from "../utils/logger";
import { withPublicApiEdgeCache } from "../cache/public-api-edge-cache";

const log = createLogger("PublicMarketplace");
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const PUBLIC_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
};

export async function restoredMarketplaceResponse(
  request: NextRequest,
  collection: PublicCollection
) {
  const rate = checkPublicReadLimit(request, `${collection}:read`, 120);
  if (rate.limited)
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rate.retryAfter ?? 60) },
      }
    );
  return withPublicApiEdgeCache(request, async () => {
    try {
      const { rows, ...pagination } = await readRestoredCollection(
        foundationServerPublicApi(),
        collection,
        request.nextUrl.searchParams
      );
      return NextResponse.json(
        {
          [collection]: rows,
          ...pagination,
          accountProfiles: [],
          sellers: [],
          businesses: collection === "businesses" ? rows : [],
        },
        { headers: PUBLIC_CACHE_HEADERS }
      );
    } catch (error) {
      if (error instanceof MarketplaceQueryError)
        return NextResponse.json(
          { error: error.message },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      log.warn("Public collection unavailable", {
        collection,
        error: error instanceof Error ? error.message : "Unknown error",
      });
      return NextResponse.json(
        { error: "Posts could not be loaded. Please try again.", code: "PUBLIC_FEED_UNAVAILABLE" },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
  });
}
