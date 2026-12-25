import { describe, expect, it } from "vitest";
import { getExpiryCountdownLabel, isExpiringSoon } from "./expiry-countdown";

const now = Date.parse("2026-03-01T10:00:00Z");
const after = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

describe("getExpiryCountdownLabel", () => {
  it.each([
    [150 * 24, "Expires in 150 days"],
    [48, "Expires in 2 days"],
    [47, "Expires in 47 hours"],
    [1, "Expires in 1 hour"],
    [1 / 60, "Expires in 1 minute"],
    [0, "Expired"],
  ])("%s hours before the end: %s", (hours, label) => {
    expect(getExpiryCountdownLabel(after(hours), now)).toBe(label);
  });

  it("says nothing without a usable date", () => {
    expect(getExpiryCountdownLabel(null, now)).toBeNull();
    expect(getExpiryCountdownLabel("not a date", now)).toBeNull();
  });
});

describe("isExpiringSoon", () => {
  it("is true from 14 days before the end, not earlier", () => {
    expect(isExpiringSoon(after(14 * 24), now)).toBe(true);
    expect(isExpiringSoon(after(14 * 24 + 1), now)).toBe(false);
    expect(isExpiringSoon(after(-1), now)).toBe(true);
    expect(isExpiringSoon(null, now)).toBe(false);
    expect(isExpiringSoon("not a date", now)).toBe(false);
  });
});
