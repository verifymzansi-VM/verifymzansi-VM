import { TOURISM_SUBCATEGORY_FIELD_GROUPS } from "@/lib/constants/categories";
import { tourismFieldVisible, tourismRates } from "./business-category-details";

const profiles: Record<
  string,
  {
    name: string;
    example: string;
    description: string;
    about: string;
    details: string;
    access: string;
  }
> = {
  A: {
    name: "Name of your stay",
    example: "Kruger Sunset Lodge",
    description: "Describe the rooms, amenities and what guests can expect.",
    about: "About the stay",
    details: "Stay details",
    access: "Getting here",
  },
  B: {
    name: "Name of your spa or retreat",
    example: "Valley Wellness Retreat",
    description: "Describe your treatments, packages and facilities.",
    about: "About the spa or retreat",
    details: "Wellness details",
    access: "Getting here",
  },
  C: {
    name: "Name of your tour or activity",
    example: "Cape Peninsula Tours",
    description: "Describe the route, activities, meeting arrangements and what is included.",
    about: "About the experience",
    details: "Experience details",
    access: "How to join",
  },
  D: {
    name: "Travel agency name",
    example: "Coastal Travel",
    description: "Describe the destinations, travel packages and booking services you offer.",
    about: "About the agency",
    details: "Travel services",
    access: "Contact and visits",
  },
  E: {
    name: "Attraction or site name",
    example: "Valley Heritage Museum",
    description: "Describe what visitors can see and do, access and admission.",
    about: "About the attraction",
    details: "Visitor information",
    access: "Getting here",
  },
  F: {
    name: "Car rental business name",
    example: "Coastal Car Hire",
    description: "Describe your vehicles, hire terms, insurance and collection options.",
    about: "About the rental",
    details: "Rental details",
    access: "Rental locations",
  },
};

export function tourismProfile(category: string | null | undefined) {
  const group = TOURISM_SUBCATEGORY_FIELD_GROUPS[category ?? ""];
  const profile = profiles[group] ?? {
    name: "Name of your stay or activity",
    example: "Kruger Sunset Lodge",
    description: "Describe what you offer visitors.",
    about: "About",
    details: "Tourism details",
    access: "Getting here",
  };
  return {
    ...profile,
    policies: group === "A" ? "Policies and house rules" : "Policies and options",
  };
}

/** Older records can still carry fields from a previously selected category. */
export function visibleTourismDetails(
  category: string | null | undefined,
  details: Record<string, unknown>
) {
  if (!category) return details;
  const group = TOURISM_SUBCATEGORY_FIELD_GROUPS[category];
  if (!group) return details;
  const visible = Object.fromEntries(
    Object.entries(details).filter(([key]) => tourismFieldVisible(group, key))
  );
  if (
    visible.price_unit &&
    !tourismRates(group, category).some((rate) => rate.value === visible.price_unit)
  )
    delete visible.price_unit;
  return visible;
}
