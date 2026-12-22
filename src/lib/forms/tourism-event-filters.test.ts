import { describe, expect, it } from "vitest";
import { TOURISM_SUBCATEGORIES } from "@/lib/constants/categories";
import { detailSearchRequest } from "@/lib/foundation/detail-search";
import { buildFoundationPostSearch } from "@/lib/foundation/post-search";
import {
  cleanDetailValue,
  detailFilterChips,
  detailFilterFields,
  detailFilterValues,
  type DetailFilterField,
} from "./tourism-event-filters";

const keys = (category?: string) =>
  detailFilterFields("tourism", category).map((field) => field.key);
const sample = (field: DetailFilterField, last = false) =>
  ({ yes: "true", rand: "500", date: "2026-12-24", select: "", checklist: "" })[field.control] ||
  field.options!.at(last ? -1 : 0)!.value;

describe("tourism and event detail filters", () => {
  it("offers each category only what its posting form asks", () => {
    expect(keys()).toEqual([]);
    for (const unknown of ["not_a_category", "constructor", "__proto__"])
      expect(keys(unknown)).toEqual([]);
    const always = ["max_price", "price_unit"];
    const stay = [
      ...always,
      "accommodation_types",
      "sleeps",
      "bedrooms",
      "meal_options",
      "tgcsa_grading",
      "amenities",
      "pets_allowed",
    ];
    expect(keys("hotel_resort")).toEqual(stay);
    expect(keys("campground_caravan")).toEqual(stay);
    expect(keys("spa_wellness_retreat")).toEqual([
      ...always,
      "treatment_types",
      "accommodation_types",
      "meal_options",
      "tgcsa_grading",
      "amenities",
      "pets_allowed",
    ]);
    const tour = [...always, "activity_types", "tour_duration"];
    expect(keys("tour_operator")).toEqual([...tour, "amenities"]);
    expect(keys("adventure_activities")).toEqual([...tour, "difficulty_level", "amenities"]);
    expect(keys("tourist_attraction")).toEqual([
      ...always,
      "visit_duration",
      "amenities",
      "guided_tours",
    ]);
    expect(keys("travel_agency")).toEqual([...always, "services_offered", "specializations"]);
    expect(keys("car_rental_tourism")).toEqual([
      ...always,
      "vehicle_types",
      "insurance_included",
      "delivery_collection",
    ]);
  });

  it("offers the category's own price units and activities", () => {
    const options = (category: string, key: string) =>
      detailFilterFields("tourism", category)
        .find((field) => field.key === key)!
        .options!.map((option) => option.value);
    expect(options("backpackers_hostel", "price_unit")[0]).toBe("bed");
    expect(options("car_rental_tourism", "price_unit")).toContain("vehicle_day");
    expect(options("safari_wildlife", "activity_types")).toContain("Big 5 Safari");
    expect(options("tour_operator", "activity_types")).not.toContain("Big 5 Safari");
  });

  it("asks an event's highest price only with paid entry", () => {
    const event = (entry?: string) =>
      detailFilterFields("events", undefined, entry).map((field) => field.key);
    expect(event()).toEqual([
      "entry",
      "event_date",
      "age_restriction",
      "accessibility",
      "parking_available",
      "food_drinks_available",
    ]);
    expect(event("free")).toEqual(event());
    expect(event("paid")).toContain("max_price");
  });

  it("gives every filter options, and a request the search accepts", () => {
    const build = (section: "tourism" | "events", category?: string) => {
      const fields = detailFilterFields(section, category, "paid");
      for (const last of [false, true]) {
        const params = new URLSearchParams(
          fields.map((field) => [
            `attr_${field.key}`,
            field.key === "entry" ? "paid" : sample(field, last),
          ])
        );
        const details = detailSearchRequest(params);
        expect(Object.keys(details!)).toHaveLength(fields.length);
        const search = section === "events" ? "events" : "tourism_hospitality";
        expect(() =>
          buildFoundationPostSearch({ category: search, activity: category, details })
        ).not.toThrow();
      }
    };
    build("events");
    for (const { value } of TOURISM_SUBCATEGORIES) build("tourism", value);
  });

  it("keeps only values that belong to the category", () => {
    const values = { sleeps: "4", vehicle_types: "SUV", max_price: "0900", pets_allowed: "no" };
    expect(detailFilterValues("tourism", "hotel_resort", values)).toEqual({
      sleeps: "4",
      max_price: "900",
    });
    expect(detailFilterValues("tourism", "car_rental_tourism", values)).toEqual({
      vehicle_types: "SUV",
      max_price: "900",
    });
    expect(detailFilterValues("tourism", undefined, values)).toEqual({});
    expect(detailFilterValues("events", undefined, { entry: "free", max_price: "50" })).toEqual({
      entry: "free",
    });
  });

  it("checks each kind of value", () => {
    const field = (control: DetailFilterField["control"]) => ({
      key: "x",
      label: "X",
      control,
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
    });
    expect(cleanDetailValue(field("rand"), "1000000")).toBe("1000000");
    for (const price of ["", "0", "1000001", "-5", "12.5", "1e3"])
      expect(cleanDetailValue(field("rand"), price)).toBeNull();
    expect(cleanDetailValue(field("date"), "2028-02-29")).toBe("2028-02-29");
    for (const day of ["2027-02-29", "2026-13-01", "0002-12-24", "24/12/2026"])
      expect(cleanDetailValue(field("date"), day)).toBeNull();
    expect(cleanDetailValue(field("checklist"), "a, b,a")).toBe("a,b");
    expect(cleanDetailValue(field("checklist"), "a,c")).toBeNull();
    expect(cleanDetailValue(field("select"), "c")).toBeNull();
  });

  it("names each choice on its chip", () => {
    const chips = detailFilterChips("events", undefined, {
      entry: "paid",
      max_price: "1500",
      event_date: "2026-12-24",
      age_restriction: "18_plus",
      accessibility: "Hearing loop",
      parking_available: "true",
    });
    expect(chips.map((chip) => chip.label)).toEqual([
      "Paid entry",
      "Up to R1\u00a0500",
      "24 Dec 2026",
      "Ages: 18+",
      "Hearing loop",
      "Parking available",
    ]);
    expect(
      detailFilterChips("tourism", "hotel_resort", { amenities: "Parking,Garden" })
    ).toMatchObject([
      { label: "Parking", field: "amenities", next: "Garden" },
      { label: "Garden", field: "amenities", next: "Parking" },
    ]);
  });
});
