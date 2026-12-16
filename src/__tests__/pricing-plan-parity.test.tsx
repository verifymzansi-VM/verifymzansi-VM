import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PricingPage from "@/app/pricing/page";
import BillingPage from "@/app/billing/page";
// Individual slot parity. The foundation browser tests check the Multi-listing tab.

vi.mock("next/navigation", () => ({
  usePathname: () => "/pricing",
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/layout/header", () => ({
  Header: () => <header data-testid="mock-header" />,
}));

vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer data-testid="mock-footer" />,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/components/dashboard/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-shell">{children}</div>
  ),
}));
vi.mock("@/lib/dashboard/sidebar-badges", () => ({ readDashboardSidebarBadges: async () => ({}) }));
const billing = vi.hoisted(() => ({ signedIn: false, freePostAvailable: true }));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: async () => {
    if (!billing.signedIn) throw new Error("signed out");
    return { api: {} };
  },
}));
vi.mock("@/lib/foundation/billing-runtime", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readFoundationMySlots: async () => ({
    slots: Array.from({ length: 25 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      source: "staff_grant",
      individual: false,
      sponsor: null,
      places: 1,
      state: "active",
      ends_at: "2027-05-24T10:00:00.000Z",
      posts: i < 10 ? [{ id: `p${i}` }] : [],
    })),
  }),
}));
vi.mock("@/lib/foundation/posting-allowance", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readPostingAllowance: async () => ({}),
  restoredPostingPlanInfo: () => ({ freePostAvailable: billing.freePostAvailable }),
}));
describe("Active-area pricing parity", () => {
  // No plan is on sale (the database catalogue cannot be read here, as when paid
  // plans are paused): the R69 prices show, nothing links to checkout.
  it("pricing page shows the R69 / R207 / R414 slot prices as opening soon, and free events", async () => {
    render(await PricingPage());
    // One Individual slot works in every section: no section picker.
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Individual" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getAllByText("Market, Business or Tourism")).toHaveLength(3);
    expect(screen.getByTestId("retail-offer-month")).toHaveTextContent("R69");
    expect(screen.getByTestId("retail-offer-quarter")).toHaveTextContent("R207");
    expect(screen.getByTestId("retail-offer-half_year")).toHaveTextContent("R414");
    expect(screen.getByTestId("retail-offer-half_year")).toHaveTextContent("R69 per 30 days");
    expect(screen.queryByText(/Popular|Best value|Save R/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("retail-offer-year")).not.toBeInTheDocument();
    expect(screen.queryByText(/12 months|R450/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("free-events")).toHaveTextContent("Free");
    expect(screen.getAllByRole("button", { name: "Opens soon" })).toHaveLength(3);
    expect(screen.getByText(/Paid slots open soon/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Choose /i })).not.toBeInTheDocument();
    expect(screen.queryByText("Mall Shops")).not.toBeInTheDocument();
  });

  it("billing page keeps the introductory trial copy", async () => {
    render(await BillingPage());
    // The trial rules now live once, in the "How billing works" FAQ.
    expect(screen.getByText("How does the free introductory post work?")).toBeInTheDocument();
    expect(
      screen.getByText(/your first post is free for\s+7\s+days, in Mzansi Market/)
    ).toBeInTheDocument();
    expect(screen.getByText(/The\s+7\s+days start when we approve the post/)).toBeInTheDocument();
    expect(screen.queryByText(/30-day launch trial|while spaces/)).not.toBeInTheDocument();
    // The Terms describe one free post per ID-reviewed person, not a campaign.
    expect(
      screen.queryByText(/Strategic, founding partner|Campaign availability/)
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Mall Shops")).not.toBeInTheDocument();
  });

  it("billing page keeps the dashboard frame and shows the member's current slots", async () => {
    billing.signedIn = true;
    billing.freePostAvailable = false;
    render(await BillingPage());
    expect(screen.getByTestId("dashboard-shell")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your current slots" })).toBeInTheDocument();
    expect(
      screen.getByText(
        /25 slots from VerifyMzansi \(free\), 10 in use, 15 empty, until 24 May 2027/
      )
    ).toBeInTheDocument();
    // The free first post is no longer offered once it can't be used.
    expect(screen.queryByRole("heading", { name: "Your first post is free" })).toBeNull();
    billing.signedIn = false;
    billing.freePostAvailable = true;
  });
});
