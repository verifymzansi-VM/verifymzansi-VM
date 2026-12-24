import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, readWebVisits } = vi.hoisted(() => ({ rpc: vi.fn(), readWebVisits: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: async () => ({ api: { rpc } }),
}));
vi.mock("@/lib/monitoring/web-analytics", () => ({ readWebVisits }));

import type { WebVisits } from "@/lib/monitoring/web-analytics";
import { growthFixture } from "@/test/staff-growth";
import { axisTop, pointsOf } from "./growth-chart-data";
import { GrowthPanel, GrowthSection, GrowthSummary } from "./growth-section";

const visits: WebVisits = {
  status: "ok",
  recent: 6,
  firstDay: "2026-09-26",
  since: "2026-09-26",
  daily: Array<number>(90).fill(10),
  estimated: Array.from({ length: 90 }, (_, i) => i < 83),
  pages: [{ label: "Home page", href: "/", views: 900 }],
};
const total = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;
const chart = (title: string) => screen.getByRole("region", { name: title });

beforeEach(() => vi.clearAllMocks());

describe("the Growth page's figures", () => {
  it("shows the totals and what they mean", () => {
    render(<GrowthPanel growth={growthFixture()} visits={visits} />);
    expect(total("Visits in the last 30 minutes")).toHaveTextContent(/6Not live: .* 10 minutes/);
    expect(total("Accounts")).toHaveTextContent(/1.240.*31 have not confirmed/);
    expect(total("Live posts")).toHaveTextContent("36Market 20 · Business 11 · Tourism & Events 5");
    expect(total("Sales")).toHaveTextContent(/R58.300\.50.*9 payments, less refunds/);
    expect(screen.getByText("Waiting for staff").closest("div")).toHaveTextContent("7");
    expect(screen.getByRole("link", { name: "Oak table" })).toHaveAttribute(
      "href",
      "/listing/11111111-1111-4111-8111-111111111111"
    );
    expect(screen.getByText("No likes in this period.")).toBeInTheDocument();
  });

  it("draws each graph for 7, 28 or 90 days, with every day in a table", () => {
    render(<GrowthPanel growth={growthFixture()} visits={visits} />);
    const period = screen.getByRole("group", { name: "Period of the graphs" });
    expect(within(period).getByRole("button", { name: "28 days" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(chart("New accounts")).toHaveTextContent("3 in the last 28 days");
    fireEvent.click(within(period).getByRole("button", { name: "90 days" }));
    expect(chart("New accounts")).toHaveTextContent("15 in the last 90 days");
    expect(within(chart("New accounts")).getAllByRole("row", { hidden: true })).toHaveLength(91);
    fireEvent.click(within(period).getByRole("button", { name: "7 days" }));
    expect(within(chart("New accounts")).getAllByRole("row", { hidden: true })).toHaveLength(8);
  });

  it("says where history starts, and never shows a day before it as 0", () => {
    render(<GrowthPanel growth={growthFixture()} visits={visits} />);
    const views = chart("Post views");
    expect(views).toHaveTextContent("Records start on 14 Dec; there is no history before that.");
    expect(
      within(views).getByRole("row", { name: "13 Dec No record", hidden: true })
    ).toBeInTheDocument();
    expect(within(views).getByRole("row", { name: "15 Dec 0", hidden: true })).toBeInTheDocument();
    expect(chart("New accounts")).not.toHaveTextContent("Records start");
  });

  it("marks estimated visits, and says who is not counted", () => {
    render(<GrowthPanel growth={growthFixture()} visits={visits} />);
    expect(chart("Visits")).toHaveTextContent("About 280 in the last 28 days");
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(chart("Visits")).toHaveTextContent(/(?<!About )70 in the last 7 days/);
    expect(screen.getByText(/does not count visitors in Europe/)).toBeInTheDocument();
  });

  it("says Not available for a source that cannot be read, never 0", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    readWebVisits.mockResolvedValue({ status: "not_connected" });
    render(await GrowthSection());
    for (const label of ["Visits in the last 30 minutes", "Accounts", "Live posts", "Sales"])
      expect(total(label)).toHaveTextContent("Not available");
    expect(total("Visits in the last 30 minutes")).toHaveTextContent(
      "Cloudflare is not connected."
    );
    expect(screen.queryByRole("group", { name: "Period of the graphs" })).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("keeps the database figures when Cloudflare does not answer, and the reverse", async () => {
    rpc.mockResolvedValue({ data: growthFixture(), error: null });
    readWebVisits.mockResolvedValue({ status: "error" });
    const { unmount } = render(await GrowthSection());
    expect(screen.getByText("Not available: Visits.")).toBeInTheDocument();
    expect(chart("Sales")).toHaveTextContent(/R6.900 in the last 28 days/);
    unmount();
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    readWebVisits.mockResolvedValue(visits);
    render(await GrowthSection());
    expect(
      screen.getByText("Not available: New accounts, post views, likes and sales.")
    ).toBeInTheDocument();
    expect(chart("Visits")).toBeInTheDocument();
  });
});

describe("Growth on Home", () => {
  it("shows the six totals and a link to the rest, without graphs or lists", async () => {
    rpc.mockResolvedValue({ data: growthFixture(), error: null });
    readWebVisits.mockResolvedValue(visits);
    render(await GrowthSummary());
    const summary = screen.getByRole("region", { name: "Growth" });
    expect(within(summary).getAllByRole("term")).toHaveLength(6);
    expect(total("Accounts")).toHaveTextContent(/1.240/);
    expect(within(summary).getByRole("link")).toHaveAttribute("href", "/admin/growth");
    expect(screen.queryByRole("region", { name: "New accounts" })).not.toBeInTheDocument();
    for (const gone of ["Day by day", "ID checks", "Top pages", "Most viewed posts"])
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it("says Not available for a source that cannot be read, never 0", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    readWebVisits.mockResolvedValue({ status: "error" });
    render(await GrowthSummary());
    expect(screen.getAllByText("Not available")).toHaveLength(6);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});

describe("graph figures", () => {
  it("ends on today and leaves days before the first record empty", () => {
    const growth = growthFixture();
    const points = pointsOf(
      {
        key: "views",
        title: "",
        meaning: "",
        unit: "count",
        firstDay: growth.first_day,
        since: growth.views.since,
        daily: growth.views.daily,
      },
      28
    );
    expect(points).toHaveLength(28);
    expect(points.at(-1)).toEqual({ day: growth.today, value: 12, estimated: false });
    expect(points.filter((p) => p.value === null)).toHaveLength(17);
  });

  it("tops the axis with a clean number", () => {
    expect([0, 4, 5, 13, 21, 100, 101, 999].map((n) => axisTop(n, 4))).toEqual([
      4, 4, 5, 20, 50, 100, 200, 1000,
    ]);
  });
});
