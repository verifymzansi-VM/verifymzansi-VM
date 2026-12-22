import { describe, expect, it } from "vitest";
import { TOURISM_ACTIVITY_TYPES, TOURISM_VEHICLE_TYPES } from "@/lib/constants/categories";
import { getCategoryDetailFields } from "./business-category-details";
import { tourismChoices } from "./tourism-choices";

describe("tourismChoices", () => {
  it("gives every free tourism list its posting form options", () => {
    const freeLists = getCategoryDetailFields("tourism_hospitality").filter(
      (field) => field.kind === "list" && !field.options
    );
    expect(freeLists).toHaveLength(8);
    for (const field of freeLists)
      expect(tourismChoices(field.name, "tour_operator")?.options.length).toBeGreaterThan(0);
    expect(tourismChoices("vehicle_types", "")?.options).toBe(TOURISM_VEHICLE_TYPES);
  });

  it("offers a tour category's own activities, and all of them without one", () => {
    expect(tourismChoices("activity_types", "safari_wildlife")?.options).toBe(
      TOURISM_ACTIVITY_TYPES.safari_wildlife
    );
    expect(tourismChoices("activity_types", "")?.options).toEqual(
      expect.arrayContaining(["City Tours", "Big 5 Safari", "Skydiving"])
    );
  });

  it("leaves other fields alone", () => {
    expect(tourismChoices("dietary_options", "")).toBeNull();
    expect(tourismChoices("constructor", "")).toBeNull();
  });
});
