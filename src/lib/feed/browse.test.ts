import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  areaBrowse,
  areaOfBrowse,
  areaOfSlide,
  clearedBrowse,
  cleanBrowseQuery,
  defaultBrowse,
  describeBrowse,
  parseBrowse,
  serializeBrowse,
} from "./browse";

describe("browse filters", () => {
  it("round-trips a full choice through the address", () => {
    const browse = {
      ...defaultBrowse("market", "Gauteng"),
      category: "vehicles",
      condition: "good",
      sort: "price_asc" as const,
      query: "bmw",
    };
    expect(parseBrowse(new URLSearchParams(serializeBrowse(browse)))).toEqual(browse);
    expect(activeFilterCount(browse)).toBe(4);
  });

  it("refuses values that are not on the site's own lists", () => {
    expect(parseBrowse(new URLSearchParams("v=admin"))).toBeNull();
    expect(parseBrowse(new URLSearchParams("v=market&province=Atlantis"))).toBeNull();
    expect(parseBrowse(new URLSearchParams("v=market&category=weapons"))).toBeNull();
    // Conditions and price sorts belong to the Market only.
    expect(parseBrowse(new URLSearchParams("v=business&condition=good"))).toBeNull();
    expect(parseBrowse(new URLSearchParams("v=business&sort=price_asc"))).toBeNull();
    expect(parseBrowse(new URLSearchParams("v=market&kind=events"))).toBeNull();
  });

  it("accepts tourism kinds and event types", () => {
    expect(
      parseBrowse(new URLSearchParams("v=tourism&kind=events&eventType=festival_concert"))
    ).toMatchObject({ kind: "events", eventType: "festival_concert" });
  });

  it("treats Tourism and Events as two sections, and only the mixed list as both", () => {
    for (const area of ["market", "business", "tourism", "events"] as const) {
      const browse = areaBrowse(area, "Limpopo");
      expect(areaOfBrowse(browse)).toBe(area);
      expect(parseBrowse(new URLSearchParams(serializeBrowse(browse)))).toEqual(browse);
      // The section itself is not a filter.
      expect(activeFilterCount(browse)).toBe(0);
    }
    const mixed = defaultBrowse("tourism");
    expect(areaOfBrowse(mixed)).toBeNull();
    // A category belongs to one of the two.
    expect(areaOfBrowse({ ...mixed, category: "hotel_resort" })).toBe("tourism");
    expect(areaOfBrowse({ ...mixed, eventType: "festival_concert" })).toBe("events");
    expect(areaOfSlide({ vertical: "tourism", kind: "event" })).toBe("events");
    expect(areaOfSlide({ vertical: "tourism", kind: "tourism" })).toBe("tourism");
  });

  it("clears filters without leaving the section", () => {
    const events = { ...areaBrowse("events", "Gauteng"), eventType: "food_wine", query: "wine" };
    expect(clearedBrowse(events)).toEqual(areaBrowse("events", "Gauteng"));
    expect(clearedBrowse({ ...defaultBrowse("tourism"), query: "wine" })).toEqual(
      defaultBrowse("tourism")
    );
  });

  it("cleans search words to letters, numbers and spaces", () => {
    expect(cleanBrowseQuery("  BMW*,  320i!! ")).toBe("BMW 320i");
    expect(cleanBrowseQuery("%%%")).toBeNull();
    expect(cleanBrowseQuery("a".repeat(80))).toHaveLength(60);
  });

  it("describes the choice in plain words", () => {
    expect(describeBrowse(defaultBrowse("tourism", "Limpopo"))).toBe("Tourism & Events in Limpopo");
    expect(describeBrowse({ ...defaultBrowse("tourism"), kind: "events" })).toBe(
      "Events in all of South Africa"
    );
    expect(describeBrowse(areaBrowse("tourism", "Limpopo"))).toBe("Tourism in Limpopo");
  });
});
