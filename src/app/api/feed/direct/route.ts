import { NextResponse, type NextRequest } from "next/server";
import { feedError, openFeedRequest, PUBLIC_FEED_CACHE } from "@/app/api/feed/_lib/feed-request";
import { withPublicApiEdgeCache } from "@/lib/cache/public-api-edge-cache";
import { foundationDirectSequence } from "@/lib/foundation/feed-read";
import { decodeRef, encodeRef } from "@/lib/feed/refs";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("FeedDirectRoute");

/**
 * GET /api/feed/direct?ref=l.<id>
 * The order to continue in after a post opened without a list (shared link,
 * search engine, a rail that ran out): same category, local first, then the
 * whole vertical. References only; slides are loaded separately.
 */
export async function GET(request: NextRequest) {
  const ref = decodeRef(request.nextUrl.searchParams.get("ref") ?? "");
  if (!ref) return feedError(400, "Invalid ref");

  const limited = openFeedRequest(request, "feed:direct", 30);
  if (limited) return limited;

  return withPublicApiEdgeCache(request, async () => {
    try {
      const sequence = await foundationDirectSequence(ref);
      if (!sequence) return feedError(404, "Post not found");
      return NextResponse.json(
        {
          v: 1,
          refs: sequence.refs.map(encodeRef),
          terminal: sequence.exhausted ? "exhausted" : "source_limit",
        },
        { headers: PUBLIC_FEED_CACHE }
      );
    } catch (error) {
      log.error("Direct sequence failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
      return feedError(500, "Could not load recommendations");
    }
  });
}
