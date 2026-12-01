import "server-only";

import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { settleStaffCommand } from "./staff-command";

/**
 * The staff Packages page (plan B4, part 5; api.get_staff_packages): every
 * Multi-listing package, newest first (at most 200), those with a problem
 * first. Staff with `payments:view` read it; the actions stay with the
 * existing invoice request queue and per-line refund tools.
 */
const instant = z.iso.datetime({ offset: true });
const cents = z.string().regex(/^[0-9]{1,12}$/);
export const STAFF_PACKAGE_PROBLEMS = [
  "invoice_unpaid",
  "post_move_failing",
  "renewal_refund_waiting",
] as const;
const staffPackageSchema = z.strictObject({
  id: z.uuid(),
  owner_id: z.uuid(),
  owner_name: z.string().max(120).nullable(),
  term_days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
  slots_bought: z.number().int().min(5).max(250),
  places: z.number().int().min(0).max(1000),
  state: z.enum(["running", "ended"]),
  starts_at: instant.nullable(),
  ends_at: instant.nullable(),
  posts: z.number().int().min(0),
  renewal: z
    .strictObject({
      slots: z.number().int().min(1).max(250),
      starts_at: instant,
      ends_at: instant,
      cancel_requested_at: instant.nullable(),
    })
    .nullable(),
  team: z
    .array(z.strictObject({ member_id: z.uuid(), name: z.string().max(120).nullable() }))
    .max(10),
  lines: z
    .array(
      z.strictObject({
        payment_id: z.uuid(),
        merchant_reference: z.string().max(100),
        payment_line_id: z.uuid(),
        // slot_package, slot_package_add or slot_package_renewal.
        category: z.string().max(40),
        slots: z.number().int().min(1).max(250),
        amount_cents: cents,
        payment_status: z.string().max(40),
        line_status: z.string().max(40),
        grant_status: z.enum(["active", "pending_verification", "revoked"]),
        starts_at: instant,
        ends_at: instant,
        paid_at: instant.nullable(),
        cancel_requested_at: instant.nullable(),
      })
    )
    .max(1000),
  problems: z.array(z.enum(STAFF_PACKAGE_PROBLEMS)).max(3),
});
export type StaffPackage = z.infer<typeof staffPackageSchema>;

/** Every package for the staff Packages page, problems first. */
export async function readStaffPackages(api: FoundationAuthenticatedApi): Promise<StaffPackage[]> {
  return (
    await settleStaffCommand(
      api.rpc("get_staff_packages", {}, { get: false }),
      z.strictObject({ items: z.array(staffPackageSchema).max(200) })
    )
  ).items;
}
