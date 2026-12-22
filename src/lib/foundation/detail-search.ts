// How the Tourism & Events page's detail filters (`attr_<key>` in the address)
// reach the database's `details`. Kept free of the option lists, which are
// large and would be bundled into every server route that searches: the page
// offers only the form's options (src/lib/forms/tourism-event-filters.ts), and
// the database refuses names and values it does not know
// (20261222060000_tourism_event_detail_filters.sql).
const LISTS =
  "accommodation_types meal_options amenities treatment_types activity_types services_offered specializations vehicle_types accessibility";
const YES =
  "pets_allowed guided_tours insurance_included delivery_collection parking_available food_drinks_available";
const COUNTS = "sleeps bedrooms";
const CHOICES =
  "price_unit tgcsa_grading tour_duration difficulty_level visit_duration entry event_date age_restriction";
const has = (names: string, key: string) => names.split(" ").includes(key);

/** The `details` of an address: undefined without any, null when malformed. */
export function detailSearchRequest(
  params: URLSearchParams
): Record<string, unknown> | null | undefined {
  const details: Record<string, unknown> = {};
  for (const [name, value] of params) {
    if (!name.startsWith("attr_")) continue;
    const key = name.slice(5);
    if (key === "max_price" && /^\d{1,7}$/.test(value))
      details.max_price_cents = Number(value) * 100;
    else if (has(LISTS, key)) details[key] = value.split(",").map((item) => item.trim());
    else if (has(YES, key) && value === "true") details[key] = true;
    else if (has(COUNTS, key) && /^\d{1,3}$/.test(value)) details[key] = Number(value);
    else if (has(CHOICES, key)) details[key] = value;
    else return null;
  }
  return Object.keys(details).length ? details : undefined;
}
