import { describe, expect, it } from "vitest";
import { isBookable } from "./seen";
import { isSaPublicHoliday, saPublicHolidays } from "./sa-public-holidays";

// 16 December 2026, 08:00 SAST.
const now = Date.parse("2026-12-16T06:00:00.000Z");
const at = (day: string, hour: number) =>
  new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+02:00`).toISOString();

describe("South African public holidays", () => {
  it("lists the fixed days, Easter's days and the Monday after a Sunday holiday", () => {
    const y2027 = saPublicHolidays(2027);
    for (const day of ["2027-01-01", "2027-03-22", "2027-03-26", "2027-03-29", "2027-12-27"])
      expect(y2027.has(day), day).toBe(true);
    // 21 March 2027 is a Sunday, so Monday 22 March is off too; Easter 2027 is 28 March.
    expect(isSaPublicHoliday("2026-12-25")).toBe(true);
    expect(isSaPublicHoliday("2026-12-24")).toBe(false);
    expect(isSaPublicHoliday("2026-04-03")).toBe(true); // Good Friday 2026
    expect(isSaPublicHoliday("2026-04-06")).toBe(true); // Family Day 2026
  });
});

describe("isBookable", () => {
  it("refuses public holidays and Sundays, and accepts an ordinary day", () => {
    expect(isBookable(at("2026-12-25", 10), now)).toBe(false); // Christmas Day
    expect(isBookable(at("2027-01-01", 11), now)).toBe(false); // New Year's Day
    expect(isBookable(at("2026-12-20", 12), now)).toBe(false); // a Sunday
    expect(isBookable(at("2026-12-21", 12), now)).toBe(true); // a Monday
    expect(isBookable(at("2026-12-19", 16), now)).toBe(true); // a Saturday
  });

  it("refuses hours outside 10:00 to 17:00 and the past", () => {
    expect(isBookable(at("2026-12-21", 9), now)).toBe(false);
    expect(isBookable(at("2026-12-21", 17), now)).toBe(false);
    expect(isBookable(at("2026-12-15", 12), now)).toBe(false);
    expect(isBookable("2026-12-21T10:30:00.000Z", now)).toBe(false);
  });
});
