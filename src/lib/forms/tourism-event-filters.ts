import {
  EVENT_ACCESSIBILITY_OPTIONS,
  EVENT_AGE_RESTRICTIONS,
  TOURISM_ACCOMMODATION_TYPES,
  TOURISM_ACTIVITY_TYPES,
  TOURISM_AMENITIES,
  TOURISM_DIFFICULTY_LEVELS,
  TOURISM_MEAL_OPTIONS,
  TOURISM_SUBCATEGORY_FIELD_GROUPS,
  TOURISM_TOUR_DURATIONS,
  TOURISM_TRAVEL_SERVICES,
  TOURISM_TRAVEL_SPECIALIZATIONS,
  TOURISM_TREATMENT_TYPES,
  TOURISM_VEHICLE_TYPES,
  TOURISM_VISIT_DURATIONS,
} from "@/lib/constants/categories";
import { formatRandAmount } from "@/lib/utils/format";
import {
  getCategoryDetailFields,
  TOURISM_PRICE_MAX_RAND,
  tourismFieldVisible,
  tourismRates,
} from "./business-category-details";

/**
 * The detail filters of the Tourism & Events page: the answers people give in
 * the posting form (create-tourism), with the form's own option lists. The
 * page address and the public list APIs carry each as `attr_<key>`; the
 * database matches them (20261222060000_tourism_event_detail_filters.sql).
 */
export type DetailSection = "tourism" | "events";
export type DetailFilterValues = Record<string, string>;

export interface DetailFilterField {
  key: string;
  label: string;
  /** `select`: one option; `checklist`: every ticked option; `yes`: a tick box. */
  control: "select" | "checklist" | "yes" | "rand" | "date";
  options?: readonly { value: string; label: string }[];
  /** The stored answer is a list, or a number that must be at least the option. */
  match?: "list" | "least";
  /** Shown before the option in a chip that would not explain itself. */
  chipPrefix?: string;
}

const ADDRESS_PREFIX = "attr_";
const asOptions = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
const atLeast = (counts: readonly number[], label: (count: number) => string) =>
  counts.map((count) => ({ value: String(count), label: label(count) }));

const GRADING_OPTIONS =
  getCategoryDetailFields("tourism_hospitality").find((field) => field.name === "tgcsa_grading")
    ?.options ?? [];

function tourismFields(category: string): DetailFilterField[] {
  // The address can name anything, an object's own "constructor" too.
  if (!Object.hasOwn(TOURISM_SUBCATEGORY_FIELD_GROUPS, category)) return [];
  const group = TOURISM_SUBCATEGORY_FIELD_GROUPS[category]!;
  const fields: DetailFilterField[] = [
    { key: "max_price", label: "Highest starting price", control: "rand" },
    {
      key: "price_unit",
      label: "Price is",
      control: "select",
      options: tourismRates(group, category),
    },
    {
      key: "activity_types",
      label: "Activity",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_ACTIVITY_TYPES[category] ?? []),
    },
    {
      key: "treatment_types",
      label: "Treatment",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_TREATMENT_TYPES),
    },
    {
      key: "vehicle_types",
      label: "Vehicle type",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_VEHICLE_TYPES),
    },
    {
      key: "services_offered",
      label: "Service",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_TRAVEL_SERVICES),
    },
    {
      key: "specializations",
      label: "Speciality",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_TRAVEL_SPECIALIZATIONS),
    },
    {
      key: "accommodation_types",
      label: "Room type",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_ACCOMMODATION_TYPES),
    },
    {
      key: "sleeps",
      label: "Number of guests",
      control: "select",
      match: "least",
      options: atLeast([1, 2, 3, 4, 5, 6, 8, 10, 15, 20], (n) => `Sleeps ${n} or more`),
    },
    {
      key: "bedrooms",
      label: "Bedrooms",
      control: "select",
      match: "least",
      options: atLeast([1, 2, 3, 4, 5, 6], (n) => `${n} bedroom${n === 1 ? "" : "s"} or more`),
    },
    {
      key: "meal_options",
      label: "Meals",
      control: "select",
      match: "list",
      options: asOptions(TOURISM_MEAL_OPTIONS),
    },
    {
      key: "tour_duration",
      label: "Tour duration",
      control: "select",
      chipPrefix: "Duration",
      options: TOURISM_TOUR_DURATIONS,
    },
    {
      key: "visit_duration",
      label: "Typical visit duration",
      control: "select",
      chipPrefix: "Visit",
      options: TOURISM_VISIT_DURATIONS,
    },
    {
      key: "difficulty_level",
      label: "Difficulty level",
      control: "select",
      chipPrefix: "Difficulty",
      options: TOURISM_DIFFICULTY_LEVELS,
    },
    {
      key: "tgcsa_grading",
      label: "Star grading",
      control: "select",
      options: GRADING_OPTIONS,
    },
    {
      key: "amenities",
      label: "Amenities",
      control: "checklist",
      options: asOptions(TOURISM_AMENITIES),
    },
    { key: "pets_allowed", label: "Pets allowed", control: "yes" },
    { key: "guided_tours", label: "Guided tours", control: "yes" },
    { key: "insurance_included", label: "Insurance included", control: "yes" },
    { key: "delivery_collection", label: "Delivery and collection", control: "yes" },
  ];
  return fields.filter(
    (field) =>
      tourismFieldVisible(group, field.key) &&
      // The form asks difficulty for adventure activities only.
      (field.key !== "difficulty_level" || category === "adventure_activities")
  );
}

const EVENT_ENTRY: DetailFilterField = {
  key: "entry",
  label: "Entry",
  control: "select",
  options: [
    { value: "free", label: "Free entry" },
    { value: "paid", label: "Paid entry" },
  ],
};
const EVENT_PRICE: DetailFilterField = {
  key: "max_price",
  label: "Highest entry price",
  control: "rand",
};
const EVENT_FIELDS: DetailFilterField[] = [
  { key: "event_date", label: "Event date", control: "date" },
  {
    key: "age_restriction",
    label: "Age restriction",
    control: "select",
    chipPrefix: "Ages",
    options: EVENT_AGE_RESTRICTIONS,
  },
  {
    key: "accessibility",
    label: "Accessibility",
    control: "checklist",
    options: asOptions(EVENT_ACCESSIBILITY_OPTIONS),
  },
  { key: "parking_available", label: "Parking available", control: "yes" },
  { key: "food_drinks_available", label: "Food and drinks available", control: "yes" },
];

/**
 * The filters of one section and category. Tourism has none before a category
 * is chosen: each category has its own questions. An event's highest price
 * belongs to paid entry.
 */
export function detailFilterFields(
  section: DetailSection,
  category: string | undefined,
  entry?: string
): DetailFilterField[] {
  if (section === "events")
    return [EVENT_ENTRY, ...(entry === "paid" ? [EVENT_PRICE] : []), ...EVENT_FIELDS];
  return category ? tourismFields(category) : [];
}

/** The value as the address carries it, or null when the field cannot hold it. */
export function cleanDetailValue(field: DetailFilterField, raw: string): string | null {
  const value = raw.trim();
  const offered = (item: string) => field.options?.some((option) => option.value === item);
  switch (field.control) {
    case "yes":
      return value === "true" ? value : null;
    case "rand":
      return /^\d{1,7}$/.test(value) &&
        Number(value) >= 1 &&
        Number(value) <= TOURISM_PRICE_MAX_RAND
        ? String(Number(value))
        : null;
    case "date": {
      if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return null;
      const day = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value) ? value : null;
    }
    case "checklist": {
      const items = [...new Set(value.split(",").map((item) => item.trim()))];
      return items.every(offered) ? items.join(",") : null;
    }
    default:
      return offered(value) ? value : null;
  }
}

/** The values that belong to this section and category; anything else is left out. */
export function detailFilterValues(
  section: DetailSection,
  category: string | undefined,
  values: DetailFilterValues
): DetailFilterValues {
  const kept: DetailFilterValues = {};
  for (const field of detailFilterFields(section, category, values.entry)) {
    const value = values[field.key] && cleanDetailValue(field, values[field.key]!);
    if (value) kept[field.key] = value;
  }
  return kept;
}

/** Every `attr_<key>` of an address, unchecked. */
export function detailAddressValues(params: URLSearchParams): DetailFilterValues {
  const values: DetailFilterValues = {};
  params.forEach((value, name) => {
    if (name.startsWith(ADDRESS_PREFIX)) values[name.slice(ADDRESS_PREFIX.length)] = value;
  });
  return values;
}

/** Writes the values to an address as `attr_<key>`. */
export function setDetailAddress(params: URLSearchParams, values: DetailFilterValues) {
  for (const [key, value] of Object.entries(values)) params.set(`${ADDRESS_PREFIX}${key}`, value);
}

/**
 * The database's `details` for an address's filters: undefined without any,
 * null when one does not belong to this section and category or is malformed.
 */
export function detailSearchRequest(
  section: DetailSection,
  category: string | undefined,
  params: URLSearchParams
): Record<string, unknown> | null | undefined {
  const values = detailAddressValues(params);
  if (Object.keys(values).length === 0) return undefined;
  const fields = detailFilterFields(section, category, values.entry);
  const details: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(values)) {
    const field = fields.find((item) => item.key === key);
    const value = field && cleanDetailValue(field, raw);
    if (!field || !value) return null;
    if (field.control === "rand") details.max_price_cents = Number(value) * 100;
    else if (field.control === "yes") details[key] = true;
    else if (field.control === "checklist") details[key] = value.split(",");
    else if (field.match === "list") details[key] = [value];
    else details[key] = field.match === "least" ? Number(value) : value;
  }
  return details;
}

export interface DetailFilterChip {
  key: string;
  label: string;
  /** The field to change when the chip is removed, and what is left of it. */
  field: string;
  next: string | undefined;
}

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** One removable chip for each chosen filter, and for each ticked option. */
export function detailFilterChips(
  section: DetailSection,
  category: string | undefined,
  values: DetailFilterValues
): DetailFilterChip[] {
  return detailFilterFields(section, category, values.entry).flatMap((field) => {
    const value = values[field.key];
    if (!value) return [];
    const chip = (label: string) => ({
      key: field.key,
      label,
      field: field.key,
      next: undefined as string | undefined,
    });
    if (field.control === "yes") return [chip(field.label)];
    if (field.control === "rand") return [chip(`Up to R${formatRandAmount(Number(value))}`)];
    if (field.control === "date") return [chip(DAY_LABEL.format(new Date(`${value}T00:00:00Z`)))];
    const labelOf = (item: string) =>
      field.options?.find((option) => option.value === item)?.label ?? item;
    if (field.control === "checklist") {
      const items = value.split(",");
      return items.map((item) => ({
        ...chip(labelOf(item)),
        key: `${field.key}-${item}`,
        next: items.filter((other) => other !== item).join(",") || undefined,
      }));
    }
    const label = labelOf(value);
    return [chip(field.chipPrefix ? `${field.chipPrefix}: ${label}` : label)];
  });
}
