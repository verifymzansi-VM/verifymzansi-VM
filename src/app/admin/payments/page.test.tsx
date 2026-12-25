import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  requests: vi.fn(),
  moves: vi.fn(),
  left: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/auth/require-staff", () => ({
  requireStaff: vi.fn(async () => ({ assignedCapabilities: ["payments:view", "payments:refund"] })),
}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api: {} })),
}));
vi.mock("@/lib/foundation/staff-payments", async (original) => ({
  ...(await original<object>()),
  readStaffPaymentList: vi.fn(async () => ({
    total: 0,
    page: 1,
    needs_attention: 0,
    awaiting_approval: 0,
    items: [],
  })),
  readStaffBankTransfers: vi.fn(async () => []),
  readStaffBankTransfersWaiting: vi.fn(async () => ({ items: [] })),
  readStaffBankTransfersExpired: vi.fn(async () => ({ unresolved: 0, items: [] })),
  readStaffRefundsLeft: reads.left,
}));
vi.mock("@/lib/foundation/customer-invoices", () => ({
  readStaffInvoices: vi.fn(async () => ({ unpaid: 0, items: [] })),
}));
vi.mock("@/lib/foundation/package-invoices", () => ({
  readStaffPackageInvoiceRequests: reads.requests,
}));
vi.mock("@/lib/foundation/package-move-failures", () => ({
  readStaffPackageMoveFailures: reads.moves,
}));
vi.mock("@/lib/foundation/ozow-refunds", () => ({ readStaffOzowRefunds: vi.fn(async () => null) }));
vi.mock("@/lib/payments/ozow-refunds", () => ({ ozowApiRefundsEnabled: () => false }));
vi.mock("@/lib/foundation/staff-sales", () => ({ readStaffSalesSummary: vi.fn(async () => null) }));
vi.mock("@/components/admin/commercial/sales-summary", () => ({ SalesSummary: () => null }));

import PaymentsAdminPage from "./page";

const page = async () => render(await PaymentsAdminPage({ searchParams: Promise.resolve({}) }));

describe("staff payments page", () => {
  it("shows no alert when everything was read", async () => {
    reads.requests.mockResolvedValue({ items: [], approval_above_cents: 5_000_000 });
    reads.moves.mockResolvedValue([]);
    reads.left.mockResolvedValue([]);
    await page();
    expect(screen.getByRole("heading", { level: 1, name: "Payments & refunds" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says which reads failed instead of leaving them out silently", async () => {
    for (const read of Object.values(reads)) read.mockRejectedValue(new Error("unavailable"));
    await page();
    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts).toEqual([
      "Package moves could not be loaded. Reload the page.",
      "Package invoice requests could not be loaded. Reload the page.",
      "Refund amounts could not be loaded. Reload the page before refunding part of a payment.",
    ]);
  });
});
