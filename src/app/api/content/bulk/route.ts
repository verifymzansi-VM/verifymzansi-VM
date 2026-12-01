import type { NextRequest } from "next/server";
import { handlePostBulkAction } from "@/lib/foundation/post-bulk-actions";

/**
 * POST /api/content/bulk
 * Bulk owner actions (plan B4): pause, reactivate, mark sold or send for
 * review up to 50 of the member's own posts. Body:
 * { operationId, action, posts: [{ id, expectedRevision }] }. Per-post results.
 */
export async function POST(request: NextRequest) {
  return handlePostBulkAction(request);
}
