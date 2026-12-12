import { type NextRequest } from "next/server";
import { z } from "zod";

import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import { settleStaffCommand, staffCommandRefusal } from "@/lib/foundation/staff-command";

const log = createLogger("BusinessVerificationSeenRequest");

import { isBookable } from "@/lib/business-verification/seen";
const schema = z.union([
  z.strictObject({
    method: z.enum(["video", "visit"]),
    slots: z.tuple([z.string().refine((v) => isBookable(v))]),
    consentScreenshots: z.literal(true),
  }),
  z.strictObject({ action: z.literal("alert"), enabled: z.boolean() }),
  z.strictObject({
    action: z.literal("respond"),
    caseId: z.uuid(),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
    accept: z.boolean(),
  }),
]);
/**
 * POST /api/businesses/[id]/verification/seen
 * The owner asks to be seen by VerifyMzansi: a live video call (default) or
 * an in-person visit where we can. Staff schedule it and report back.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "business-verification:seen",
    mutate: true,
    successStatus: 201,
    unavailableMessage: "The business check could not be confirmed. Reload before trying again.",
    signInMessage: "Sign in to request a business check",
    refusal: staffCommandRefusal,
    command: async (api, body) => {
      const id = z.uuid().parse((await params).id);
      const input = schema.parse(body);
      if ("action" in input) {
        const rpc =
          input.action === "alert"
            ? api.rpc(
                "set_visit_alert",
                { p_business: id, p_enabled: input.enabled },
                { get: false }
              )
            : api.rpc(
                "answer_seen_proposal",
                {
                  p_business: id,
                  p_case: input.caseId,
                  p_expected: input.expectedUpdatedAt,
                  p_accept: input.accept,
                },
                { get: false }
              );
        return settleStaffCommand(rpc, z.strictObject({ ok: z.literal(true) }));
      }
      return settleStaffCommand(
        api.rpc(
          "request_frontend_business_seen",
          {
            p_business: id,
            p_method: input.method,
            p_slots: input.slots,
            p_consent: input.consentScreenshots,
          },
          { get: false }
        ),
        z.strictObject({
          caseId: z.uuid(),
          status: z.literal("pending"),
          reused: z.boolean().optional(),
        })
      );
    },
  });
}
