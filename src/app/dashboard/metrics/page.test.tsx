import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerUser: vi.fn(async () => ({ id: "member-1" })),
  readFoundationServerSession: vi.fn(async () => ({
    api: {},
    account: { account_id: "member-1" },
  })),
}));
vi.mock("@/lib/foundation/post-manager", () => ({
  readRestoredPostManager: vi.fn(async () => {
    throw new Error("unavailable");
  }),
}));
vi.mock("@/lib/foundation/post-performance", () => ({
  readFoundationPostPerformance: vi.fn(async () => ({
    posts: 3,
    live_posts: 2,
    views: 40,
    engaged_views: 12,
    leads: 4,
    last_30_days: { impression: 90, detail_view: 25, whatsapp_click: 5, unique_viewers: 18 },
    top_posts: [],
    sources: [],
    showroom_turns: [],
  })),
}));

import MetricsPage from "./page";

describe("Performance page", () => {
  it("shows card labels in full and says how all-time views are counted", async () => {
    render(await MetricsPage());
    const views = screen.getByText("Views, all time").closest("li")!;
    expect(views).toHaveTextContent("40");
    expect(views).toHaveTextContent("One view per visitor a day for each post");
    expect(screen.getByText("Views, all time")).not.toHaveClass("truncate");
  });

  it("puts the 30-day views next to post opens, as two separate figures", async () => {
    const { container } = render(await MetricsPage());
    const figures = [...container.querySelectorAll("dl")][0]!;
    const labels = [...figures.querySelectorAll("dt")].map((term) => term.textContent);
    expect(labels.slice(0, 4)).toEqual([
      "Appearances in lists",
      "Post opens",
      "Views",
      "WhatsApp clicks",
    ]);
    expect(labels.filter((label) => label === "Views")).toHaveLength(1);
    const value = (label: string) =>
      within(figures).getByText(label).nextElementSibling?.textContent;
    expect(value("Post opens")).toBe("25");
    expect(value("Views")).toBe("18");
  });
});
