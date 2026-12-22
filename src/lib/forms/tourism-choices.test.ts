import { describe, expect, it } from "vitest";
import { TOURISM_ACTIVITY_TYPES, TOURISM_VEHICLE_TYPES } from "@/lib/constants/categories";
import { getCategoryDetailFields, TOURISM_BACKUP_UTILITIES } from "./business-category-details";
import { tourismChoices } from "./tourism-choices";

const names = (field: string, subcategory: string) =>
  tourismChoices(field, subcategory)?.options.map((option) => option.label);

describe("tourismChoices", () => {
  it("gives every tourism list its posting form options", () => {
    const lists = getCategoryDetailFields("tourism_hospitality").filter(
      (field) => field.kind === "list"
    );
    expect(lists).toHaveLength(9);
    for (const field of lists)
      expect(tourismChoices(field.name, "tour_operator")?.options.length).toBeGreaterThan(0);
    expect(names("vehicle_types", "")).toEqual(TOURISM_VEHICLE_TYPES);
    expect(tourismChoices("backup_utilities", "")?.options).toBe(TOURISM_BACKUP_UTILITIES);
  });

  it("offers a tour category's own activities, and all of them without one", () => {
    expect(names("activity_types", "safari_wildlife")).toEqual(
      TOURISM_ACTIVITY_TYPES.safari_wildlife
    );
    expect(names("activity_types", "")).toEqual(
      expect.arrayContaining(["City Tours", "Big 5 Safari", "Skydiving"])
    );
  });

  it("leaves other fields alone", () => {
    expect(tourismChoices("dietary_options", "")).toBeNull();
    expect(tourismChoices("constructor", "")).toBeNull();
  });
});
