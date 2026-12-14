import type { NextRequest } from "next/server";
import { z } from "zod";

import { isBookable, PREMISES_TYPES } from "@/lib/business-verification/seen";
import { createLogger } from "@/lib/utils/logger";
import { handleFoundationOwnerRoute } from "@/lib/foundation/owner-route";
import {
  FoundationStaffCommandError,
  settleStaffCommand,
  staffCommandRefusal,
} from "@/lib/foundation/staff-command";
import { currentBusinessClaim, readStaffSeenCase } from "@/lib/foundation/business-seen";

const log = createLogger("AdminBusinessVerificationVisit");

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim") }),
  z.object({
    action: z.literal("schedule"),
    expectedUpdatedAt: z.string().min(10).max(64),
    callerPhone: z
      .string()
      .regex(/^[+]27[1-9][0-9]{8}$/)
      .optional(),
    scheduledFor: z.string().refine((v) => isBookable(v)),
  }),
  z.object({
    action: z.literal("report"),
    expectedUpdatedAt: z.string().min(10).max(64),
    outcome: z.enum(["seen", "not_confirmed"]),
    identityConfirmed: z.boolean(),
    signage: z.boolean(),
    productsSeen: z.string().trim().min(3).max(500),
    premisesType: z.enum(PREMISES_TYPES).nullable(),
    notes: z.string().trim().max(1000).nullable(),
    /** Visits: the town or city where the business was seen (public on the sticker). */
    city: z.string().trim().max(80).nullable().optional(),
  }),
]);

/**
 * POST /api/admin/business-verification/[id]/visit
 * "schedule": the verifier takes the check and books a time (the owner is
 * told the date and the official WhatsApp number for video calls). "report": the verifier who
 * took it records what they saw; a different staff member approves.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleFoundationOwnerRoute({
    request: request,
    log,
    action: "business-verification:visit",
    mutate: true,
    requireCaller: true,
    maxBytes: 10000,
    signInMessage: "Sign in to work on business checks",
    unavailableMessage: "The check could not be updated. Reload the case.",
    refusal: staffCommandRefusal,
    command: async (api, payload, caller) => {
      const line = z
        .strictObject({
          action: z.literal("line"),
          phone: z.string().regex(/^[+]27[6-8][0-9]{8}$/),
          enabled: z.boolean(),
        })
        .safeParse(payload);
      if (line.success)
        return settleStaffCommand(
          api.rpc(
            "manage_viewing_line",
            { p_phone: line.data.phone, p_enabled: line.data.enabled },
            { get: false }
          ),
          z.strictObject({ ok: z.literal(true) })
        );
      const coverage = z
        .strictObject({ action: z.literal("coverage"), enabled: z.boolean() })
        .safeParse(payload);
      if (coverage.success) {
        const city = z
          .string()
          .regex(/^[a-z][a-z0-9_]{0,79}$/)
          .parse((await params).id);
        return settleStaffCommand(
          api.rpc(
            "set_visit_coverage",
            { p_city: city, p_enabled: coverage.data.enabled },
            { get: false }
          ),
          z.strictObject({ ok: z.literal(true) })
        );
      }
      const id = z.uuid().parse((await params).id);
      const input = schema.parse(payload);
      if (input.action === "claim") {
        const item = await readStaffSeenCase(api, id);
        if (!item || item.status !== "pending" || item.seen.report?.by === caller?.accountId)
          throw new FoundationStaffCommandError(
            409,
            "Choose a pending viewing that another person has not already claimed."
          );
        const claim = await settleStaffCommand(
          api.rpc("claim_evidence_case", { p_case_id: id }, { get: false }),
          z.object({ case_id: z.literal(id) })
        );
        return { ok: claim.case_id === id };
      }
      const expected = z.iso.datetime({ offset: true }).parse(input.expectedUpdatedAt);
      if (!caller) throw new Error("Verified reviewer required");
      let rpc;
      if (input.action === "schedule") {
        const claim = await currentBusinessClaim(api, caller.accountId, id, false);
        const args = {
          p_case: id,
          p_expected: expected,
          p_scheduled: input.scheduledFor,
          ...(claim ? { p_generation: claim.generation, p_nonce: claim.nonce } : {}),
        };
        rpc = input.callerPhone
          ? api.rpc(
              "schedule_viewing_call",
              { ...args, p_phone: input.callerPhone },
              { get: false }
            )
          : api.rpc("schedule_frontend_seen_check", args, { get: false });
      } else {
        const { action: _action, expectedUpdatedAt: _expected, ...report } = input;
        rpc = api.rpc(
          "report_frontend_seen_check",
          { p_case: id, p_expected: expected, p_report: report },
          { get: false }
        );
      }
      return settleStaffCommand(
        rpc,
        z.strictObject({ ok: z.literal(true), updatedAt: z.iso.datetime({ offset: true }) })
      );
    },
  });
}
