import { describe, expect, it } from "vitest";
import {
  formatCompactCount,
  formatStaffPerson,
  formatZAR,
  formatZARShort,
  formatDate,
  formatDateTime,
  formatRelativeTime,
  formatPhone,
  saCalendarDaysBetween,
} from "./format";

// ── formatZAR ───────────────────────────────────────────────────────────────

describe("formatZAR", () => {
  it("formats cents to rand with 2 decimals", () => {
    expect(formatZAR(26000)).toMatch(/R\s?260[\.,]00/);
    expect(formatZAR(0)).toMatch(/R\s?0[\.,]00/);
    expect(formatZAR(150)).toMatch(/R\s?1[\.,]50/);
  });

  it("prints exactly R, a space, the rands and two decimals", () => {
    // en-ZA may use a comma or a dot as the decimal separator.
    expect(formatZAR(26000)).toMatch(/^R 260[.,]00$/);
    expect(formatZAR(9999)).toMatch(/^R 99[.,]99$/);
  });

  it.each([NaN, Infinity, -Infinity])("shows R 0.00 for %s instead of a broken amount", (value) => {
    expect(formatZAR(value)).toMatch(/^R 0[.,]00$/);
  });
});

// ── formatZARShort ──────────────────────────────────────────────────────────

describe("formatZARShort", () => {
  it("formats round amounts without decimals", () => {
    expect(formatZARShort(26000)).toBe("R260");
    expect(formatZARShort(10000)).toBe("R100");
  });

  it("formats non-round amounts with decimals", () => {
    const result = formatZARShort(15050);
    expect(result).toMatch(/R150[\.,]50/);
  });
});

// ── formatDate ──────────────────────────────────────────────────────────────

describe("formatDate", () => {
  it("formats a date string", () => {
    const result = formatDate("2026-02-19T00:00:00Z");
    expect(result).toContain("2026");
    expect(result).toMatch(/Feb/);
  });

  it("formats a Date object", () => {
    const result = formatDate(new Date("2026-06-15T12:00:00Z"));
    expect(result).toContain("2026");
  });
});

// ── formatDateTime ──────────────────────────────────────────────────────────

describe("formatDateTime", () => {
  it("includes time component", () => {
    const result = formatDateTime("2026-02-19T14:30:00Z");
    expect(result).toContain("2026");
    // The time formatting depends on locale, just check it's longer than date-only
    expect(result.length).toBeGreaterThan(8);
  });
});

// ── formatRelativeTime ──────────────────────────────────────────────────────

describe("formatRelativeTime", () => {
  it('returns "just now" for very recent timestamps', () => {
    const now = new Date();
    expect(formatRelativeTime(now)).toBe("just now");
  });

  it("returns minutes for timestamps minutes ago", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
    expect(formatRelativeTime(fiveMinAgo)).toBe("5 minutes ago");
  });

  it("returns hours for timestamps hours ago", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    expect(formatRelativeTime(twoHoursAgo)).toBe("2 hours ago");
  });

  it("returns singular forms", () => {
    const oneMinAgo = new Date(Date.now() - 60 * 1000);
    expect(formatRelativeTime(oneMinAgo)).toBe("1 minute ago");

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    expect(formatRelativeTime(oneHourAgo)).toBe("1 hour ago");
  });

  it("returns days for timestamps days ago", () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    expect(formatRelativeTime(threeDaysAgo)).toBe("3 days ago");
  });

  it("returns weeks for timestamps weeks ago", () => {
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    expect(formatRelativeTime(twoWeeksAgo)).toBe("2 weeks ago");
  });

  it("returns months for timestamps months ago", () => {
    const threeMonthsAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    expect(formatRelativeTime(threeMonthsAgo)).toBe("3 months ago");
  });

  it("falls back to formatted date for very old timestamps", () => {
    const oldDate = new Date("2020-01-01T00:00:00Z");
    const result = formatRelativeTime(oldDate);
    expect(result).toContain("2020");
  });
});

// ── formatPhone ─────────────────────────────────────────────────────────────

describe("formatPhone", () => {
  it("formats +27 numbers", () => {
    expect(formatPhone("+27821234567")).toBe("+27 82 123 4567");
  });

  it("formats 0-prefix numbers", () => {
    expect(formatPhone("0821234567")).toBe("082 123 4567");
  });

  it("returns unrecognized numbers as-is", () => {
    expect(formatPhone("555-1234")).toBe("555-1234");
  });
});

// ── saCalendarDaysBetween ───────────────────────────────────────────────────

describe("saCalendarDaysBetween", () => {
  it("returns 0 for two moments on the same SAST day", () => {
    // 08:00 and 23:30 SAST on 10 March.
    expect(saCalendarDaysBetween("2026-03-10T06:00:00Z", "2026-03-10T21:30:00Z")).toBe(0);
  });

  it("counts SAST midnight, not UTC midnight, as the day boundary", () => {
    // 21:00 SAST on 10 March to 00:30 SAST on 11 March (still 10 March in UTC).
    expect(saCalendarDaysBetween("2026-03-10T19:00:00Z", "2026-03-10T22:30:00Z")).toBe(1);
  });

  it("counts whole days ahead and behind", () => {
    expect(saCalendarDaysBetween("2026-03-10T10:00:00Z", "2026-03-13T08:00:00Z")).toBe(3);
    expect(saCalendarDaysBetween("2026-03-13T08:00:00Z", "2026-03-10T10:00:00Z")).toBe(-3);
  });

  it("returns NaN for invalid dates", () => {
    expect(saCalendarDaysBetween("not-a-date", "2026-03-10T10:00:00Z")).toBeNaN();
  });
});

describe("formatCompactCount", () => {
  it("keeps small counts exact and shortens large ones", () => {
    expect(formatCompactCount(0)).toBe("0");
    expect(formatCompactCount(999)).toBe("999");
    expect(formatCompactCount(1434)).toBe("1.4K");
    expect(formatCompactCount(2000)).toBe("2K");
    expect(formatCompactCount(12_500)).toBe("13K");
    expect(formatCompactCount(1_250_000)).toBe("1.3M");
    expect(formatCompactCount(-5)).toBe("0");
  });
});

describe("formatStaffPerson", () => {
  it("names a staff screen's person by short name and account reference", () => {
    const id = "1a2b3c4d-0000-4000-8000-000000000001";
    expect(formatStaffPerson("Thando D.", id)).toBe("Thando D. · 1a2b3c4d…");
    expect(formatStaffPerson(null, id)).toBe("1a2b3c4d…");
    expect(formatStaffPerson("", id)).toBe("1a2b3c4d…");
  });
});
