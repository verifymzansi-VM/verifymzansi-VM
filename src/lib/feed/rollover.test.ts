import { describe, expect, it } from "vitest";
import { areaBrowse, defaultBrowse } from "./browse";
import { AREA_ORDER, nextArea, rolloverBrowse, rolloverCue, rolloverStart } from "./rollover";

describe("area roll-over", () => {
  it("runs Tourism, Events, Business, Market and loops", () => {
    expect(AREA_ORDER).toEqual(["tourism", "events", "business", "market"]);
    expect(nextArea("tourism")).toBe("events");
    expect(nextArea("events")).toBe("business");
    expect(nextArea("business")).toBe("market");
    expect(nextArea("market")).toBe("tourism");
  });

  it("goes back the other way", () => {
    expect(nextArea("tourism", -1)).toBe("market");
    expect(nextArea("market", -1)).toBe("business");
    expect(nextArea("business", -1)).toBe("events");
    expect(nextArea("events", -1)).toBe("tourism");
  });

  it("keeps the province and resets the area's own filters", () => {
    const from = {
      ...defaultBrowse("tourism", "KwaZulu-Natal"),
      kind: "events" as const,
      eventType: "music",
      sort: "newest" as const,
      query: "jazz",
    };
    expect(rolloverBrowse(from, "business")).toEqual(defaultBrowse("business", "KwaZulu-Natal"));
    expect(rolloverBrowse(defaultBrowse("market"), "tourism")).toEqual({
      ...defaultBrowse("tourism"),
      kind: "stays",
    });
    expect(rolloverBrowse(areaBrowse("tourism", "Limpopo"), "events")).toEqual({
      ...defaultBrowse("tourism", "Limpopo"),
      kind: "events",
    });
  });

  it("brings back an area's earlier filters with the current province", () => {
    const earlier = { ...defaultBrowse("market", "Gauteng"), category: "vehicles" };
    const from = defaultBrowse("business", "Limpopo");
    expect(rolloverBrowse(from, "market", earlier)).toEqual({ ...earlier, province: "Limpopo" });
    // Another area's memory is never used.
    expect(rolloverBrowse(from, "tourism", earlier)).toEqual(areaBrowse("tourism", "Limpopo"));
    // Tourism and Events share a list page but never each other's filters.
    const stays = { ...areaBrowse("tourism"), category: "hotel_resort" };
    expect(rolloverBrowse(from, "events", stays)).toEqual(areaBrowse("events", "Limpopo"));
  });

  it("leaves tourism and events mixed past both of them", () => {
    const mixed = defaultBrowse("tourism");
    expect(nextArea(rolloverStart(mixed, 1), 1)).toBe("business");
    expect(nextArea(rolloverStart(mixed, -1), -1)).toBe("market");
    expect(rolloverStart(areaBrowse("events"), -1)).toBe("events");
  });

  it("names the new area and the province in the cue", () => {
    expect(rolloverCue("business", "KwaZulu-Natal")).toBe("Business · KwaZulu-Natal");
    expect(rolloverCue("events", null)).toBe("Events");
  });
});
