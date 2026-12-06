import { z } from "zod";
import type { FoundationPublicApi } from "./public-api";

const addonKind = z.enum(["boost", "featured", "urgent"]);
const cents = (maximum: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]{2,8}$/)
    .pipe(
      z
        .string()
        .refine(
          (value) => Number(value) >= 100 && Number(value) <= maximum,
          "Price outside catalogue bounds"
        )
    );
const plan = z.strictObject({
  id: z.uuid(),
  code: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  label: z.string().min(1).max(120),
  area: z.enum(["market", "business", "tourism_events"]).nullable(),
  price_cents: cents(100000000),
  currency: z.literal("ZAR"),
  duration_days: z.number().int().min(1).max(366),
  activation_period_days: z.number().int().min(1).max(366).optional(),
  activations_per_period: z.number().int().positive().nullable().optional(),
  slot_capacity: z.number().int().min(1).max(1000),
  max_photos: z.number().int().min(1).max(50),
  max_videos: z.number().int().min(0).max(10),
  // Paid add-ons were removed from the website (item 37). The add-on fields
  // are optional so that the database can drop them before or after this code.
  // Keep them optional: the database no longer sends them, but the reviewed
  // rollback of 20261125044115_retire_paid_addons.sql puts them back and
  // relies on this reader accepting both shapes.
  addon_capabilities: z
    .array(addonKind)
    .max(3)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
});
const addon = z.strictObject({
  id: z.uuid(),
  kind: addonKind,
  days: z.number().int().min(1).max(90),
  price_cents: cents(10000000),
  currency: z.literal("ZAR"),
});
const catalogue = z
  .strictObject({
    plans: z.array(plan).max(1000),
    addons: z.array(addon).max(1000).optional(),
  })
  .refine((value) => {
    const ids = [...value.plans, ...(value.addons ?? [])].map((row) => row.id);
    return new Set(ids).size === ids.length;
  }, "Duplicate catalogue identity");
export type FoundationBillingCatalogue = z.infer<typeof catalogue>;
type FoundationCataloguePlan = FoundationBillingCatalogue["plans"][number];

/** posting-v4's Individual slot: one slot for any posting area, at most 4 at
 * a time per person (more only with a staff-raised limit). */
export function isIndividualSlotPlan(
  plan: Pick<FoundationCataloguePlan, "code" | "area" | "slot_capacity">
) {
  return (
    plan.area === null && plan.slot_capacity === 1 && /^individual_(30|90|180)d$/.test(plan.code)
  );
}

/** The Individual slot plans on sale, shortest term first. */
export function individualSlotPlans(catalogue: FoundationBillingCatalogue) {
  return catalogue.plans
    .filter(isIndividualSlotPlan)
    .sort((a, b) => a.duration_days - b.duration_days);
}

/** Exact public DTO; decimal cents remain canonical strings across transport. */
export function parseFoundationBillingCatalogue(input: unknown): FoundationBillingCatalogue {
  const parsed = catalogue.safeParse(input);
  if (!parsed.success) throw new Error("Invalid foundation billing catalogue");
  return parsed.data;
}

/** No automatic retries: the same rule will apply to command adapters whose
 * server transaction may commit before a transport timeout is observed.
 */
export async function readFoundationBillingCatalogue(
  api: FoundationPublicApi
): Promise<FoundationBillingCatalogue> {
  const { data, error } = await api.rpc("billing_catalogue");
  if (error) throw new Error("Foundation billing catalogue unavailable");
  return parseFoundationBillingCatalogue(data);
}

const paymentLimitsSchema = z.strictObject({
  online_max_cents: z.number().int().positive().max(100_000_000),
});
/** The most one online (Ozow) payment may be, in cents: the database's one
 * setting (api.get_payment_limits, public like the catalogue,
 * 20261117082020_online_payment_limit.sql). Above it a new order is paid by
 * invoice and bank transfer, a renewal is split, a package is bought by
 * invoice and an invoice is paid by bank transfer only. */
export async function readFoundationPaymentLimits(
  api: FoundationPublicApi
): Promise<{ onlineMaxCents: number }> {
  const { data, error } = await api.rpc("get_payment_limits");
  if (error) throw new Error("Foundation payment limits unavailable");
  const parsed = paymentLimitsSchema.safeParse(data);
  if (!parsed.success) throw new Error("Invalid foundation payment limits");
  return { onlineMaxCents: parsed.data.online_max_cents };
}
