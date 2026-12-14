import { describe, expect, it } from "vitest";
import { describeTaps } from "./describe-taps";

const none = { whatsapp: 0, phone: 0, website: 0, directions: 0, booking: 0, tickets: 0 };

describe("each post's taps by type on the Performance page", () => {
  it("reads like the proposal: '42 WhatsApp taps, 9 website visits'", () => {
    expect(describeTaps({ ...none, whatsapp: 42, website: 9 })).toBe(
      "42 WhatsApp taps, 9 website visits"
    );
  });

  it("uses one for a single tap and names every kind that happened", () => {
    expect(describeTaps({ ...none, phone: 1, booking: 2, tickets: 1, directions: 3 })).toBe(
      "1 call, 2 booking taps, 1 ticket tap, 3 directions taps"
    );
  });

  it("says nothing when there were no taps or before the database update", () => {
    expect(describeTaps(none)).toBeNull();
    expect(describeTaps(null)).toBeNull();
  });
});
