import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleOrganisationRoute } from "@/app/api/foundation/_lib/organisation-route";
import {
  createFoundationInviteToken,
  hashFoundationInviteToken,
  input,
  settle,
} from "@/lib/foundation/organisations";

const uuid = z.uuid();
// The reason the business sees: 5 to 500 characters.
const reason = z.string().trim().min(5).max(500);

const schema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("decide"),
      applicationId: uuid,
      decision: z.enum(["approve", "decline", "request_info"]),
      note: z.string().trim().max(1000).optional(),
    })
    // A decline always says why.
    .refine((value) => value.decision !== "decline" || (value.note ?? "").length >= 5),
  z.object({ action: z.literal("revoke"), affiliationId: uuid, reason }),
  z.object({
    action: z.literal("sponsor"),
    affiliationId: uuid,
    sponsorType: z.enum(["ORGANISATION", "VERIFYMZANSI_FOUNDING"]),
    reason,
  }),
  z.object({
    action: z.literal("set_type"),
    affiliationId: uuid,
    affiliationType: z.enum(["participant", "member"]),
  }),
  z.object({
    action: z.literal("set_member_until"),
    affiliationId: uuid,
    memberUntil: z.iso.date().nullable(),
  }),
  z.object({ action: z.literal("end_sponsorship"), sponsorshipId: uuid, reason }),
  z.object({ action: z.literal("invite_business") }),
  z.object({
    action: z.literal("accept_agreement"),
    agreementVersion: z.enum(["sponsor-agreement-v1", "institution-agreement-v1"]),
    signedName: z.string().trim().min(2).max(160).optional(),
  }),
]);

/**
 * POST /api/organisations/:id/manage
 * Organisation administrators decide affiliation requests, manage members and
 * sponsored places, make a business invitation link and accept the
 * organisation's agreement. Each command re-checks that the caller is an
 * ID-reviewed administrator of the organisation that owns the record; staff
 * never act for an organisation.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleOrganisationRoute(request, "organisation:manage", true, async (api, body) => {
    const org = input(uuid, (await context.params).id);
    const value = input(schema, body);
    const call = <T>(
      item: string | null,
      args: { p_value?: string; p_note?: string },
      answer: z.ZodType<T>
    ) =>
      settle(
        api.rpc(
          "execute_frontend_organisation_action",
          // An organisation-wide action (invite, agreement) names no item (SQL null).
          { p_org: org, p_item: item as string, p_action: value.action, ...args },
          { get: false }
        ),
        answer
      );
    const changed = z.looseObject({ id: z.uuid() });
    switch (value.action) {
      case "decide":
        return {
          success: true,
          data: await call(
            value.applicationId,
            { p_value: value.decision, ...(value.note ? { p_note: value.note } : {}) },
            changed
          ),
        };
      case "revoke":
        return {
          success: true,
          data: await call(value.affiliationId, { p_note: value.reason }, changed),
        };
      case "set_type":
        return {
          success: true,
          data: await call(value.affiliationId, { p_value: value.affiliationType }, changed),
        };
      case "set_member_until":
        return {
          success: true,
          data: await call(
            value.affiliationId,
            value.memberUntil ? { p_value: value.memberUntil } : {},
            changed
          ),
        };
      case "sponsor":
        return {
          success: true,
          data: await call(
            value.affiliationId,
            {
              p_value: value.sponsorType === "ORGANISATION" ? "organisation" : "founding",
              p_note: value.reason,
            },
            changed
          ),
        };
      case "end_sponsorship":
        return {
          success: true,
          data: await call(value.sponsorshipId, { p_note: value.reason }, changed),
        };
      case "invite_business": {
        // The token goes back to the administrator once, in the link they
        // copy; only its hash is stored.
        const token = createFoundationInviteToken();
        const invite = await call(
          null,
          { p_value: await hashFoundationInviteToken(token) },
          z.strictObject({ invite_id: z.uuid(), expires_at: z.string() })
        );
        return {
          success: true,
          data: { link: `/organisation-invite?token=${token}`, expiresAt: invite.expires_at },
        };
      }
      case "accept_agreement":
        return {
          success: true,
          data: await call(
            null,
            {
              p_value: value.agreementVersion,
              ...(value.signedName ? { p_note: value.signedName } : {}),
            },
            z.strictObject({ agreement_version: z.string(), accepted_at: z.string() })
          ),
        };
    }
  });
}
