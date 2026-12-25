import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const readStaffPackages = vi.hoisted(() => vi.fn());
const readStaffPackageMoveFailures = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/require-staff", () => ({ requireStaff: vi.fn(async () => ({})) }));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api: {} })),
}));
vi.mock("@/lib/foundation/staff-packages", () => ({ readStaffPackages }));
vi.mock("@/lib/foundation/package-move-failures", () => ({ readStaffPackageMoveFailures }));

import StaffPackagesPage from "./page";

const item = {
  id: "11111111-1111-4111-8111-111111111111",
  owner_id: "22222222-2222-4222-8222-222222222222",
  owner_name: "Thandi N.",
  term_days: 30,
  slots_bought: 5,
  places: 5,
  state: "running",
  starts_at: "2026-12-01T08:00:00Z",
  ends_at: "2026-12-31T08:00:00Z",
  posts: 2,
  renewal: null,
  team: [],
  problems: [],
  lines: [
    {
      payment_line_id: "33333333-3333-4333-8333-333333333333",
      category: "slot_package",
      merchant_reference: "abc123",
      slots: 5,
      amount_cents: "50000",
      payment_status: "complete",
      paid_at: "2026-12-01T08:00:00Z",
      grant_status: "active",
      starts_at: "2026-12-01T08:00:00Z",
      ends_at: "2026-12-31T08:00:00Z",
      cancel_requested_at: null,
    },
  ],
};

beforeEach(() => {
  readStaffPackages.mockResolvedValue([item]);
  readStaffPackageMoveFailures.mockResolvedValue([]);
});

describe("staff packages page", () => {
  it("shows short prices and dates with their year", async () => {
    render(await StaffPackagesPage());
    expect(screen.getByRole("cell", { name: "R500" })).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "1 December 2026 to 31 December 2026" })
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "paid 1 December 2026" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the package moves could not be read, and still lists the packages", async () => {
    readStaffPackageMoveFailures.mockRejectedValue(new Error("unavailable"));
    render(await StaffPackagesPage());
    expect(screen.getByRole("alert")).toHaveTextContent("Package moves could not be loaded.");
    expect(screen.getByRole("list", { name: "Packages" })).toBeInTheDocument();
  });
});
