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

export interface TourismChoices {
  hint: string;
  options: readonly string[];
}

const CHOICES = new Map<string, TourismChoices>([
  [
    "accommodation_types",
    {
      hint: "Select all accommodation styles you offer.",
      options: TOURISM_ACCOMMODATION_TYPES,
    },
  ],
  [
    "meal_options",
    {
      hint: "Tick all meal plans or dining options available to guests.",
      options: TOURISM_MEAL_OPTIONS,
    },
  ],
  [
    "treatment_types",
    { hint: "Select the treatments your spa offers.", options: TOURISM_TREATMENT_TYPES },
  ],
  [
    "services_offered",
    {
      hint: "Select all travel services your agency provides.",
      options: TOURISM_TRAVEL_SERVICES,
    },
  ],
  [
    "specializations",
    { hint: "Select your areas of travel expertise.", options: TOURISM_TRAVEL_SPECIALIZATIONS },
  ],
  [
    "vehicle_types",
    { hint: "Select all vehicle categories available for hire.", options: TOURISM_VEHICLE_TYPES },
  ],
  [
    "amenities",
    {
      hint: "Select all facilities and amenities available on site.",
      options: TOURISM_AMENITIES,
    },
  ],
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
      options: TOURISM_ACTIVITY_TYPES[subcategory] ?? Object.values(TOURISM_ACTIVITY_TYPES).flat(),
    };
  }
  return CHOICES.get(field) ?? null;
}
