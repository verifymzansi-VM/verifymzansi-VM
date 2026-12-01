import type { NextRequest } from "next/server";
import { createLogger } from "@/lib/utils/logger";
import { handlePrivacyStaffRoute } from "@/lib/foundation/privacy-requests";
import {
  orderAccountErasure,
  recordClosureCredit,
  staffDeletionRequest,
} from "@/lib/foundation/account-closure";

const log = createLogger("DSARDeletion");

/**
 * POST /api/admin/dsar/deletion
 *
 * The staff half of a deletion request (owner decisions C1 and C3):
 *   erase     → closes the account now (typed ERASE); erased after 30 days
 *   credited  → the closure credit is paid by this section 14 refund (with
 *               a reason when it is less than the suggested credit)
 *   none_due  → no credit is due, with the reason
 * The database checks the capabilities (dsar:manage, or payments:refund for
 * the credit) and a fresh authenticator code.
 */
export async function POST(req: NextRequest) {
  return handlePrivacyStaffRoute(req, log, "deletion", async (api, body) => {
    const input = staffDeletionRequest.parse(body);
    if (input.action === "erase") return { erasure: await orderAccountErasure(api, input) };
    return {
      credit: await recordClosureCredit(
        api,
        input.action === "credited"
          ? {
              requestId: input.requestId,
              decision: "credited",
              refundId: input.refundId,
              reason: input.reason,
            }
          : { requestId: input.requestId, decision: "none_due", reason: input.reason }
      ),
    };
  });
}
