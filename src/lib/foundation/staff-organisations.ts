import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";
import { applicationPublicContacts } from "./organisation-management-data";
import {
  foundationOrganisationTypes,
  foundationOrganisationStatuses,
  input,
  instant,
  key,
  objectKey,
  settle,
  FoundationOrganisationError,
  slug,
} from "./organisations";
const count = z.number().int().nonnegative();
export function readFrontendStaffOrganisationDirectory(api: FoundationAuthenticatedApi) {
  return settleStaffCommand(
    api.rpc("get_frontend_staff_organisation_directory", {}, { get: false }),
    z
      .strictObject({
        total: count,
        items: z
          .array(
            z.strictObject({
              id: z.uuid(),
              slug,
              name: z.string(),
              organisation_type: z.enum(foundationOrganisationTypes),
              programme_status: z.enum(foundationOrganisationStatuses),
              is_public: z.boolean(),
              ends_at: instant.nullable(),
              sponsored_capacity: count,
              affiliated: count,
              pending: count,
              sponsored: count,
            })
          )
          .max(200),
      })
      .refine(({ total, items }) => items.length === Math.min(total, 200))
  );
}
// The RPC includes an operator row; project an explicit editor subset before
// passing it to the browser. Unknown future/private columns are discarded.
const organisation = z.object({
  id: z.uuid(),
  slug,
  name: z.string(),
  organisation_type: z.enum(foundationOrganisationTypes),
  description: z.string().nullable(),
  programme_description: z.string().nullable(),
  service_area: z.string().nullable(),
  province_id: key.nullable(),
  website: z.string().nullable(),
  public_email: z.string().nullable(),
  public_phone: z.string().nullable(),
  programme_status: z.enum(foundationOrganisationStatuses),
  programme_starts_at: instant.nullable(),
  programme_ends_at: instant.nullable(),
  affiliation_wording: z.string(),
  sponsorship_wording: z.string(),
  sponsored_capacity: count,
  admin_limit: count.min(1).max(50),
  accepting_applications: z.boolean(),
  is_public: z.boolean(),
  show_on_strip: z.boolean(),
  show_on_home: z.boolean(),
  display_order: count,
  revision: count.min(1),
  logo_object_id: z.uuid().nullable(),
  logo_object_key: objectKey.nullable(),
  logo_permission_at: instant.nullable(),
  logo_permission_reference: z.string().nullable(),
  // The authority check and the accepted agreement
  // (20261203200027_sponsors_and_institutions.sql).
  authority_checked_at: instant.nullable().optional(),
  authority_check_note: z.string().nullable().optional(),
  agreement_version: z.string().nullable().optional(),
  agreement_accepted_at: instant.nullable().optional(),
  active_affiliations: count,
  open_applications: count,
  // Its sponsor invoices (20261203200027_sponsors_and_institutions.sql).
  invoices: z
    .array(
      z.strictObject({
        id: z.uuid(),
        invoice_number: z.string(),
        status: z.enum(["issued", "paid", "void"]),
        places: count,
        term_days: count.nullable(),
        total_cents: count,
        purchase_order: z.string().nullable(),
        issued_at: instant,
        due_on: z.iso.date(),
        paid_at: instant.nullable(),
      })
    )
    .optional(),
  admins: z
    .array(
      z.strictObject({
        account_id: z.uuid(),
        role: z.enum(["owner", "admin"]),
        display_name: z.string().nullable(),
        created_at: instant,
      })
    )
    .max(50),
  open_invites: z
    .array(z.strictObject({ id: z.uuid(), email: z.string(), expires_at: instant }))
    .max(200),
  programmes: z
    .array(z.strictObject({ id: z.uuid(), slug, name: z.string(), active: z.boolean() }))
    .max(1000),
  notes: z.array(z.strictObject({ id: z.uuid(), note: z.string(), created_at: instant })).max(50),
});
export async function readFrontendStaffOrganisationDetail(
  api: FoundationAuthenticatedApi,
  id: string
) {
  const record = await settleStaffCommand(
    api.rpc("get_frontend_staff_organisation_detail", { p_id: id }, { get: false }),
    // From 20261119065758_privacy_tightening_2 the detail carries no applicant
    // contacts; staff then ask for one pending application's contact.
    organisation.extend({ public_contacts: applicationPublicContacts.optional() }).nullable()
  );
  if (record && record.id !== id)
    throw new FoundationStaffCommandError(503, "Organisation details could not be confirmed.");
  return record;
}
export async function readFoundationStaffOrganisation(
  api: FoundationAuthenticatedApi,
  value: unknown
) {
  const { id } = input(z.strictObject({ id: z.uuid() }), value);
  const record = await settle(
    api.rpc("staff_get_organisation", { p_id: id.toLowerCase() }),
    organisation.nullable()
  );
  if (record && record.id !== id.toLowerCase())
    throw new FoundationOrganisationError("unavailable");
  return record;
}

const registration = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  organisation_type: z.enum([
    "chamber_of_commerce",
    "professional_body",
    "business_association",
    "tourism_association",
  ]),
  website: z.string().nullable(),
  official_email: z.string(),
  applicant_name: z.string().nullable(),
  created_at: instant,
  status: z.enum(["submitted", "approved", "refused"]),
  decided_at: instant.nullable(),
  decision_reason: z.string().nullable(),
  letter_ready: z.boolean(),
  organisation_id: z.uuid().nullable(),
});
export type StaffOrganisationRegistration = z.infer<typeof registration>;
/** Staff's "Registrations waiting" list (and the last 90 days' decisions). */
export async function readFoundationStaffRegistrations(api: FoundationAuthenticatedApi) {
  return settleStaffCommand(
    api.rpc("get_staff_organisation_registrations", {}, { get: false }),
    z.array(registration).max(200)
  );
}
