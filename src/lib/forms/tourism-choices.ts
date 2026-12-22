import {
  TOURISM_ACCOMMODATION_TYPES,
  TOURISM_ACTIVITY_TYPES,
  TOURISM_AMENITIES,
  TOURISM_MEAL_OPTIONS,
  TOURISM_TRAVEL_SERVICES,
  TOURISM_TRAVEL_SPECIALIZATIONS,
  TOURISM_TREATMENT_TYPES,
  TOURISM_VEHICLE_TYPES,
} from "@/lib/constants/categories";
import { TOURISM_BACKUP_UTILITIES } from "./business-category-details";

export interface TourismChoices {
  hint?: string;
  options: readonly { value: string; label: string }[];
}

const asOptions = (names: readonly string[]) => names.map((name) => ({ value: name, label: name }));

const CHOICES = new Map<string, TourismChoices>([
  [
    "accommodation_types",
    {
      hint: "Select all accommodation styles you offer.",
      options: asOptions(TOURISM_ACCOMMODATION_TYPES),
    },
  ],
  [
    "meal_options",
    {
      hint: "Tick all meal plans or dining options available to guests.",
      options: asOptions(TOURISM_MEAL_OPTIONS),
    },
  ],
  [
    "treatment_types",
    { hint: "Select the treatments your spa offers.", options: asOptions(TOURISM_TREATMENT_TYPES) },
  ],
  [
    "services_offered",
    {
      hint: "Select all travel services your agency provides.",
      options: asOptions(TOURISM_TRAVEL_SERVICES),
    },
  ],
  [
    "specializations",
    {
      hint: "Select your areas of travel expertise.",
      options: asOptions(TOURISM_TRAVEL_SPECIALIZATIONS),
    },
  ],
  [
    "vehicle_types",
    {
      hint: "Select all vehicle categories available for hire.",
      options: asOptions(TOURISM_VEHICLE_TYPES),
    },
  ],
  [
    "amenities",
    {
      hint: "Select all facilities and amenities available on site.",
      options: asOptions(TOURISM_AMENITIES),
    },
  ],
  ["backup_utilities", { options: TOURISM_BACKUP_UTILITIES }],
]);

/**
 * The posting form's tick boxes for a tourism detail, or null when the detail
 * is not asked with tick boxes. Activities follow the tourism category; a post
 * without a tour category is offered all of them.
 */
export function tourismChoices(field: string, subcategory: string): TourismChoices | null {
  if (field === "activity_types") {
    return {
      hint: "Select the activities included in your offering.",
      options: asOptions(
        TOURISM_ACTIVITY_TYPES[subcategory] ?? Object.values(TOURISM_ACTIVITY_TYPES).flat()
      ),
    };
  }
  return CHOICES.get(field) ?? null;
}
