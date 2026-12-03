import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PricingPage from "@/app/pricing/page";
import BillingPage from "@/app/billing/page";
import type * as Pricing from "@/lib/constants/pricing";

// Individual slot parity, checked with package sales switched off (no
// Multi-listing tab). It is on in production (owner's decision of 22 November 2026). The
// foundation browser tests check the Multi-listing tab.
vi.mock("@/lib/constants/pricing", async (importOriginal) => ({
  ...(await importOriginal<typeof Pricing>()),
  PACKAGES_ON_SALE: false,
}));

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
describe("Active-area pricing parity", () => {
  // No plan is on sale (the database catalogue cannot be read here, as when paid
  // plans are paused): the R69 prices show, nothing links to checkout.
  it("pricing page shows the R69 / R207 / R414 slot prices as opening soon, and free events", async () => {
    render(await PricingPage());
    // One Individual slot works in every section: no section picker, and no
    // Multi-listing tab while packages are not on sale.
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Multi-listing/ })).not.toBeInTheDocument();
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
    // Multi-listing and sponsor prices are hidden while they are not on sale.
    expect(screen.queryByRole("link", { name: /multi-listing|sponsor/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Multi-listing price|Sponsor fee/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/R650|R50\b|R140|R250|R1,200|R15,000/)).not.toBeInTheDocument();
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
});
