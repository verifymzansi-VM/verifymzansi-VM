import { describe, expect, it } from "vitest";
import { defaultChips } from "./stat-chips";

describe("defaultChips", () => {
  it("uses Tourism & Events for the fourth dashboard card", () => {
    const chips = defaultChips({
      liveListings: 5,
      unreadLeads: 2,
      businesses: 3,
      activePromos: 4,
    });

    expect(chips).toHaveLength(4);
    expect(chips[1]).toMatchObject({ label: "New enquiries", href: "/dashboard/leads", value: 2 });
    expect(chips[3]).toMatchObject({
      label: "Tourism & Events",
      href: "/dashboard/tourism-events",
      value: 4,
    });
  });
});
