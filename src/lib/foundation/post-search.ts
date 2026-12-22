import { z } from "zod";
import { publicPostCoreSchema, validPublicPostCore } from "./public-post-contract";
import type { FoundationPublicApi } from "./public-api";
import { foundationBusinessTypeSchema } from "./business-type";
import { SEARCH_MAX_OFFSET } from "./search-depth";

const key = z.string().regex(/^[a-z][a-z0-9_]{0,79}$/);
const area = z.enum(["market", "business", "tourism_events"]);
const condition = z.enum(["new", "like_new", "good", "fair", "for_parts"]);
const priceMode = z.enum(["amount", "free", "on_request"]);
const cursor = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[A-Za-z0-9_-]+={0,2}$/);
const range = z
  .strictObject({ min: z.number().optional(), max: z.number().optional() })
  .refine((value) => value.min === undefined || value.max === undefined || value.min <= value.max);
const cents = z.number().int().min(0).max(999999999999);
const detailChoice = z.string().min(1).max(80);
const detailOptions = z.array(detailChoice).min(1).max(20);
const detailMinimum = z.number().int().min(1).max(999);
const yes = z.literal(true);
// What a tourism business or an event says about itself in the posting form
// (20261222060000_tourism_event_detail_filters.sql). The website offers the
// form's options (src/lib/forms/tourism-event-filters.ts).
const details = z.strictObject({
  max_price_cents: cents.optional(),
  price_unit: detailChoice.optional(),
  sleeps: detailMinimum.optional(),
  bedrooms: detailMinimum.optional(),
  accommodation_types: detailOptions.optional(),
  meal_options: detailOptions.optional(),
  amenities: detailOptions.optional(),
  treatment_types: detailOptions.optional(),
  activity_types: detailOptions.optional(),
  services_offered: detailOptions.optional(),
  specializations: detailOptions.optional(),
  vehicle_types: detailOptions.optional(),
  tgcsa_grading: detailChoice.optional(),
  tour_duration: detailChoice.optional(),
  difficulty_level: detailChoice.optional(),
  visit_duration: detailChoice.optional(),
  pets_allowed: yes.optional(),
  guided_tours: yes.optional(),
  insurance_included: yes.optional(),
  delivery_collection: yes.optional(),
  entry: z.enum(["free", "paid"]).optional(),
  event_date: z.iso.date().optional(),
  age_restriction: detailChoice.optional(),
  accessibility: detailOptions.optional(),
  parking_available: yes.optional(),
  food_drinks_available: yes.optional(),
});
const request = z
  .strictObject({
    q: z.string().max(200).optional(),
    sort: z.enum(["newest", "relevance", "price_asc", "price_desc"]).optional(),
    area: area.optional(),
    category: key.optional(),
    activity: key.optional(),
    province: key.optional(),
    city: key.optional(),
    condition: condition.optional(),
    price_mode: priceMode.optional(),
    min_price_cents: cents.optional(),
    max_price_cents: cents.optional(),
    details: details.optional(),
    attributes: z
      .record(
        key,
        z.union([
          z.boolean(),
          z.string().max(200),
          range,
          z.array(z.string().max(200)).min(1).max(20),
        ])
      )
      .optional(),
    cursor: cursor.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).max(SEARCH_MAX_OFFSET).optional(),
    post_id: z.uuid().optional(),
    business_type: foundationBusinessTypeSchema.optional(),
    event_state: z.enum(["active", "upcoming", "ongoing", "ended", "all"]).optional(),
    event_order: z.enum(["start_asc", "end_desc"]).optional(),
    // A business's storefront (its package's listings) and, inside it, a
    // vehicle make (20261121131915_business_storefront.sql).
    storefront: z.uuid().optional(),
    make: z.string().min(1).max(80).optional(),
    // One organisation's supported posts, one of its programmes or its
    // sponsored posts; posts of one kind; ids only, up to 200
    // (20261126062428_catalogue_filters_in_database.sql).
    organisation: z
      .string()
      .max(60)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
    programme: z.uuid().optional(),
    sponsored: z.literal(true).optional(),
    kind: z.enum(["listing", "business", "event"]).optional(),
    ids_only: z.literal(true).optional(),
  })
  .refine((value) => (value.limit ?? 0) <= 48 || value.ids_only)
  .refine((value) => (!value.programme && !value.sponsored) || Boolean(value.organisation))
  .refine((value) => !value.make || Boolean(value.storefront))
  .refine((value) => value.offset === undefined || !value.cursor)
  .refine(
    (value) =>
      (!value.event_order && value.sort !== "price_asc" && value.sort !== "price_desc") ||
      value.offset !== undefined
  )
  .refine((value) => !value.activity || Boolean(value.category))
  .refine((value) => !value.city || Boolean(value.province))
  .refine(
    (value) =>
      !value.attributes || Object.keys(value.attributes).length === 0 || Boolean(value.category)
  )
  .refine(
    (value) =>
      !value.details ||
      value.category === "events" ||
      (value.category === "tourism_hospitality" && Boolean(value.activity))
  )
  .refine(
    (value) =>
      (value.min_price_cents === undefined && value.max_price_cents === undefined) ||
      value.price_mode === "amount"
  )
  .refine(
    (value) =>
      value.min_price_cents === undefined ||
      value.max_price_cents === undefined ||
      value.min_price_cents <= value.max_price_cents
  );
const item = z
  .strictObject({
    ...publicPostCoreSchema.shape,
    summary: z.string().max(300),
    score: z
      .string()
      .max(40)
      .regex(/^[0-9]+(?:\.[0-9]+)?$/)
      .nullable(),
  })
  .refine(validPublicPostCore);

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const page = z
  .strictObject({
    items: z.array(item).max(48),
    sort: z.enum(["newest", "relevance", "price_asc", "price_desc"]),
    total: count,
    facets: z.strictObject({ categories: z.record(key, count) }),
    next_cursor: cursor.nullable(),
  })
  .refine(
    (value) =>
      new Set(value.items.map((row) => row.id)).size === value.items.length &&
      value.total >= value.items.length
  )
  .refine((value) =>
    value.items.every((row) =>
      value.sort === "relevance" ? row.score !== null : row.score === null
    )
  )
  .refine((value) => value.next_cursor === null || value.items.length > 0);
export type FoundationPostSearchPage = z.infer<typeof page>;

/** Strict public filters only; SQL remains authoritative for current taxonomy,
 * category facets, term normalization, visibility, totals and cursor binding.
 * The opaque cursor is forwarded byte-for-byte, never decoded or rounded.
 */
export function buildFoundationPostSearch(input: unknown) {
  const result = request.safeParse(input);
  if (!result.success) throw new Error("Invalid foundation search request");
  if (new TextEncoder().encode(JSON.stringify(result.data)).length > 4096)
    throw new Error("Invalid foundation search request");
  return { p_request: result.data };
}
export function parseFoundationPostSearch(input: unknown): FoundationPostSearchPage {
  const result = page.safeParse(input);
  if (!result.success) throw new Error("Invalid foundation search response");
  return result.data;
}
export async function searchFoundationPosts(
  api: FoundationPublicApi,
  input: unknown
): Promise<FoundationPostSearchPage> {
  const { data, error } = await api.rpc("search_posts", buildFoundationPostSearch(input));
  if (error) throw new Error("Foundation search unavailable");
  return parseFoundationPostSearch(data);
}

const idPage = z
  .strictObject({
    items: z.array(z.uuid()).max(200),
    sort: page.shape.sort,
    total: count,
    facets: page.shape.facets,
    next_cursor: cursor.nullable(),
  })
  .refine((value) => new Set(value.items).size === value.items.length);
/** The ids of a search's results in its order (ids_only, up to 200 a call),
 * and its total. */
export async function searchFoundationPostIds(api: FoundationPublicApi, input: object) {
  const { data, error } = await api.rpc(
    "search_posts",
    buildFoundationPostSearch({ ...input, ids_only: true })
  );
  if (error) throw new Error("Foundation search unavailable");
  const result = idPage.safeParse(data);
  if (!result.success) throw new Error("Invalid foundation search response");
  return { ids: result.data.items, total: result.data.total };
}
