import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-session", () => ({ readFoundationServerSession: vi.fn() }));
vi.mock("@/lib/foundation/staff-costs", () => ({ readFoundationStaffCosts: vi.fn() }));
vi.mock("@/lib/foundation/operations-health", () => ({ readStaffOperationsHealth: vi.fn() }));
vi.mock("@/lib/monitoring/cloudflare", () => ({ readCloudflareTraffic: vi.fn() }));

import { CostsCard, DatabaseCard, EmailCard, TrafficCard, usageText } from "./site-health";

const line = (metric: string, used: string | null, free: string | null, extra = {}) => ({
  metric,
  label: metric === "database_bytes" ? "Database size" : "Stored files",
  unit: "bytes" as const,
  provider: "Supabase",
  period: "current" as const,
  measurement: "database_observation" as const,
  billing_scope: "project" as const,
  source_url: null,
  used,
  free_quantity: free,
  percent_of_free: null,
  level: "ok" as const,
  overage_note: "Free plan about 500 MB",
  verified_on: null,
  ...extra,
});
const costs = {
  generated_at: "2026-12-01T10:00:00Z",
  lines: [
    line("database_bytes", String(125 * 1024 * 1024), String(500 * 1024 * 1024)),
    line("object_storage_bytes", String(2 * 1024 ** 3), String(10 * 1024 ** 3)),
  ],
} as unknown as Parameters<typeof DatabaseCard>[0]["costs"];

describe("website health cards", () => {
  it("says Not connected or Could not load, never zero", () => {
    const { rerender } = render(<TrafficCard traffic={{ status: "not_connected" }} />);
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    rerender(<TrafficCard traffic={{ status: "error" }} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    rerender(<DatabaseCard costs={null} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    rerender(<EmailCard emails={null} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    rerender(<CostsCard costs={null} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    expect(screen.queryByText(/all clear/i)).not.toBeInTheDocument();
  });

  it("shows today and the week from Cloudflare", () => {
    render(
      <TrafficCard
        traffic={{
          status: "ok",
          today: { visitors: 12, pageViews: 30, requests: 300, serverErrors: 2 },
          week: { visitors: 52, pageViews: 130, requests: 1200, serverErrors: 5 },
        }}
      />
    );
    expect(screen.getByText("12 · 52")).toBeInTheDocument();
    expect(screen.getByText("2 · 5")).toBeInTheDocument();
  });

  it("shows the database and storage against their plan limits", () => {
    render(<DatabaseCard costs={costs} />);
    expect(screen.getByText("125 MB of 500 MB (25%)")).toBeInTheDocument();
    expect(screen.getByText("2 GB of 10 GB (20%)")).toBeInTheDocument();
  });

  it("shows email waiting and stuck from our own send list", () => {
    render(<EmailCard emails={{ waiting: 3, stuck: 1, items: [] } as never} />);
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("words a line it could not measure", () => {
    expect(usageText(undefined)).toBe("Could not load");
    expect(usageText(line("x", null, "1") as never)).toBe("Could not load");
  });
});
