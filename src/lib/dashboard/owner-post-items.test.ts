import { describe, expect, it } from "vitest";
import {
  applyDashboardExpiryStatus,
  buildDashboardItems,
  bulkActionsForItem,
  countExpiringSoon,
  groupDashboardItems,
  isLiveEvent,
  replacedRejectedIds,
  type DashboardItem,
} from "./owner-post-items";

const now = new Date("2026-12-16T10:00:00Z");
const future = "2027-05-24T10:00:00Z";

const listing = (id: string, status = "live", extra: Record<string, unknown> = {}) => ({
  id,
  title: `Listing ${id}`,
  status,
  area: "MZANSI_MARKET",
  created_at: "2026-12-01T10:00:00Z",
  expires_at: future,
  ...extra,
});
const business = (id: string, area: string, status = "live") => ({
  id,
  business_name: `Business ${id}`,
  status,
  area,
  created_at: "2026-12-01T10:00:00Z",
  expires_at: future,
});
const event = (id: string, status = "live", extra: Record<string, unknown> = {}) => ({
  id,
  title: `Event ${id}`,
  status,
  promotion_type: "event",
  created_at: "2026-12-01T10:00:00Z",
  end_date: "2027-01-01T10:00:00Z",
  ...extra,
});

describe("buildDashboardItems and groupDashboardItems", () => {
  it("counts live posts in every section, as the My posts Live tab does", () => {
    // The account in the report: 4 Market, 2 Business, 5 tourism venues, 1 event.
    const items = buildDashboardItems(
      [listing("l1"), listing("l2"), listing("l3"), listing("l4")],
      [
        business("b1", "MZANSI_BUSINESS"),
        business("b2", "MZANSI_BUSINESS"),
        ...["t1", "t2", "t3", "t4", "t5"].map((id) => business(id, "PROMOTIONS_EVENTS")),
      ],
      [event("e1"), event("e0", "rejected")]
    ).map((item) => applyDashboardExpiryStatus(item, now));
    const groups = groupDashboardItems(items);
    expect(groups.active).toHaveLength(12);
    expect(groups.rejected).toHaveLength(1);
    expect(items.filter((i) => i.area === "PROMOTIONS_EVENTS")).toHaveLength(7);
    expect(items.find((i) => i.id === "t1")).toMatchObject({ source: "business" });
  });

  it("shows a live post past its window as ended", () => {
    const [item] = buildDashboardItems(
      [listing("l1", "live", { expires_at: "2026-12-01T00:00:00Z" })],
      [],
      []
    ).map((i) => applyDashboardExpiryStatus(i, now));
    expect(groupDashboardItems([item]).expired).toHaveLength(1);
  });
});

describe("replacedRejectedIds", () => {
  const item = (
    id: string,
    status: string,
    created: string,
    title = "Day One Fest 2027"
  ): DashboardItem => ({
    id,
    status,
    title,
    area: "PROMOTIONS_EVENTS",
    source: "promotion",
    created_at: created,
  });

  it("marks a rejected post that has a newer copy with the same title in the same section", () => {
    const items = [
      item("old", "rejected", "2026-12-01T10:00:00Z"),
      item("new", "live", "2026-12-01T11:00:00Z", "  day one  FEST 2027 "),
    ];
    expect([...replacedRejectedIds(items)]).toEqual(["old"]);
  });

  it("leaves a rejected post alone when the other copy is older, rejected or elsewhere", () => {
    expect(
      replacedRejectedIds([
        item("rejected", "rejected", "2026-12-02T10:00:00Z"),
        item("older-live", "live", "2026-12-01T10:00:00Z"),
      ]).size
    ).toBe(0);
    expect(
      replacedRejectedIds([
        item("a", "rejected", "2026-12-01T10:00:00Z"),
        item("b", "rejected", "2026-12-02T10:00:00Z"),
      ]).size
    ).toBe(0);
    expect(
      replacedRejectedIds([
        item("a", "rejected", "2026-12-01T10:00:00Z"),
        { ...item("b", "live", "2026-12-02T10:00:00Z"), area: "MZANSI_MARKET" },
      ]).size
    ).toBe(0);
  });
});

describe("isLiveEvent and countExpiringSoon", () => {
  it("treats only live events as events that end", () => {
    const [live, rejected, venue] = buildDashboardItems(
      [],
      [business("t1", "PROMOTIONS_EVENTS")],
      [event("e1"), event("e2", "rejected")]
    ).sort((a, b) => a.id.localeCompare(b.id));
    expect(isLiveEvent(live)).toBe(true);
    expect(isLiveEvent(rejected)).toBe(false);
    expect(isLiveEvent(venue)).toBe(false);
  });

  it("counts posts in every section that stop showing within the window, not events", () => {
    const soon = "2026-12-20T10:00:00Z";
    const items = buildDashboardItems(
      [listing("l1", "live", { expires_at: soon }), listing("l2")],
      [{ ...business("b1", "MZANSI_BUSINESS"), expires_at: soon }],
      [event("e1", "live", { end_date: soon })]
    );
    expect(countExpiringSoon(items, 7, now)).toBe(2);
  });
});

describe("bulkActionsForItem", () => {
  const post = (status: string, extra: Partial<DashboardItem> = {}) =>
    ({ status, source: "listing", status_reason: null, promotion_type: null, ...extra }) as const;

  it("offers only the bulk actions that apply to the post's state", () => {
    expect(bulkActionsForItem(post("live"))).toEqual(["pause", "mark_sold"]);
    expect(bulkActionsForItem(post("live", { source: "business" }))).toEqual(["pause"]);
    expect(bulkActionsForItem(post("expired"))).toEqual(["reactivate"]);
    expect(
      bulkActionsForItem(post("expired", { source: "promotion", promotion_type: "event" }))
    ).toEqual([]);
    expect(bulkActionsForItem(post("draft"))).toEqual(["send_for_review"]);
    expect(bulkActionsForItem(post("rejected"))).toEqual(["send_for_review"]);
    expect(bulkActionsForItem(post("rejected"), true)).toEqual([]);
    expect(bulkActionsForItem(post("pending_review"))).toEqual([]);
  });
});
