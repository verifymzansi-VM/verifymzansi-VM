import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatPlanPrice, RETAIL_OFFERS, SPONSOR_PROGRAMME_PRICES } from "@/lib/constants/pricing";
import type { MarketplaceArea } from "@/types/enums";
import { PricingOffers, type RetailPricingOffer } from "./pricing-offers";

// The foundation catalogue gives every section the same Individual slot plan
// (src/lib/commercial/plans.ts), as the seeded plan ids below.
const PLAN_IDS: Record<number, string> = {
  30: "d6ca48e5-43be-40df-8d8c-72c98a6fda96",
  90: "6a449457-2384-457e-9434-23c2b0e73127",
  180: "ce4ef578-344a-4816-ab6a-6961bec46621",
};

const offers: RetailPricingOffer[] = RETAIL_OFFERS.map((offer) => {
  const id = PLAN_IDS[offer.durationDays]!;
  return {
    ...offer,
    planIds: { MZANSI_MARKET: id, MZANSI_BUSINESS: id, PROMOTIONS_EVENTS: id } as Record<
      MarketplaceArea,
      string
    >,
  };
});

describe("PricingOffers", () => {
  it("shows Individual slots and free events without a tab row while only they are on sale", () => {
    const { container } = render(<PricingOffers offers={offers} onSale showMultiListing={false} />);

    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    // What a slot includes, on each term's card.
    for (const tier of ["month", "quarter", "half_year"] as const) {
      const card = screen.getByTestId(`retail-offer-${tier}`);
      for (const text of [
        "1 live post at a time",
        "10 photos and 1 video",
        "Up to 4 posts per 30 days",
        "Market, Business or Tourism",
      ])
        expect(within(card).getByText(text)).toBeInTheDocument();
    }
    // Approved edits grow with the term (2, 6, 12); a free event gets 2.
    for (const [testId, edits] of [
      ["retail-offer-month", 2],
      ["retail-offer-quarter", 6],
      ["retail-offer-half_year", 12],
      ["free-events", 2],
    ] as const)
      expect(
        within(screen.getByTestId(testId)).getByText(`${edits} approved edits per post`)
      ).toBeInTheDocument();
    expect(screen.getByText(/Hold up to 4 slots at a time\./)).toBeInTheDocument();
    // "How billing works" and the ZAR note, once.
    expect(screen.getAllByRole("link", { name: "How billing works" })).toHaveLength(1);
    expect(container.textContent?.match(/Prices in ZAR/g)).toHaveLength(1);
    expect(container.textContent).not.toMatch(/Where will you post|Need 5 or more|sponsor/i);
    expect(container.textContent).not.toMatch(/R100|Multi-listing|renews automatically/);
  });

  it("links each term to the section-free Individual slot checkout, the 90-day term highlighted", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing={false} />);

    for (const [tier, days, price] of [
      ["month", 30, "R69"],
      ["quarter", 90, "R207"],
      ["half_year", 180, "R414"],
    ] as const) {
      const card = screen.getByTestId(`retail-offer-${tier}`);
      expect(within(card).getByTestId("retail-offer-price")).toHaveTextContent(price);
      expect(within(card).getByRole("link", { name: `Choose ${days} days` })).toHaveAttribute(
        "href",
        `/billing/checkout?plan=${PLAN_IDS[days]}`
      );
    }
    expect(within(screen.getByTestId("retail-offer-month")).getByText("Paid once")).toBeVisible();
    expect(
      within(screen.getByTestId("retail-offer-quarter")).getByText("R69 per 30 days")
    ).toBeVisible();
    // The owner's billing card look: only the 90-day card is highlighted and filled.
    const quarter = screen.getByTestId("retail-offer-quarter");
    expect(quarter.className).toMatch(/ring-4/);
    expect(within(quarter).getByRole("link").className).toMatch(/bg-brand-green-600/);
    for (const tier of ["month", "half_year"] as const) {
      const card = screen.getByTestId(`retail-offer-${tier}`);
      expect(card.className).not.toMatch(/ring-4/);
      expect(within(card).getByRole("link").className).toMatch(/border-input/);
    }
  });

  it("offers free events as a card beside the slots", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing={false} />);
    const events = screen.getByTestId("free-events");
    expect(within(events).getByTestId("retail-offer-price")).toHaveTextContent("Free");
    expect(within(events).getByText("No slot needed")).toBeInTheDocument();
    expect(within(events).getByText("Live until the event ends")).toBeInTheDocument();
    expect(within(events).getByRole("link", { name: "Post an event" })).toHaveAttribute(
      "href",
      "/post/create-tourism?type=event"
    );
  });

  it("shows prices without a way to buy while paid slots are off sale", () => {
    render(<PricingOffers offers={offers} onSale={false} showMultiListing={false} />);
    expect(screen.getAllByRole("button", { name: "Opens soon" })).toHaveLength(3);
    expect(screen.queryByRole("link", { name: /^Choose / })).toBeNull();
    expect(screen.getByText(/Paid slots open soon/)).toBeInTheDocument();
  });

  it("says nothing renews automatically only where asked (the billing page)", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing={false} renewalNote />);
    expect(screen.getByText(/Nothing renews automatically\./)).toBeInTheDocument();
  });

  it("adds a Multi-listing tab with one card per term while packages are on sale", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Individual", "Multi-listing"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", tabs[0]!.id);

    fireEvent.click(screen.getByRole("tab", { name: "Multi-listing" }));
    const panel = screen.getByRole("tabpanel");
    for (const [days, from, example] of [
      [30, 50_000, 100_000],
      [90, 150_000, 300_000],
      [180, 300_000, 600_000],
    ] as const) {
      const card = within(panel).getByTestId(`package-offer-${days}`);
      // Rand amounts use the site format, with a no-break space ("R1 000").
      expect(within(card).getByTestId("retail-offer-price").textContent).toBe(
        formatPlanPrice(from)
      );
      expect(card).toHaveTextContent("From");
      expect(card).toHaveTextContent("R100 per slot per 30 days");
      expect(card).toHaveTextContent("5 to 250 slots, 1 live post each");
      expect(card).toHaveTextContent("Up to 4 posts go live per slot per 30 days");
      expect(card).toHaveTextContent("All slots end together");
      expect(card.textContent).toContain(`Example: 10 slots = ${formatPlanPrice(example)}`);
      expect(within(card).getByRole("link", { name: `Choose ${days} days` })).toHaveAttribute(
        "href",
        "/pricing/multi-listing"
      );
    }
    expect(panel).toHaveTextContent("ID review first. One package per account.");
    // Parts of packages that are not built are never offered.
    expect(panel.textContent).not.toMatch(/team|invoice|renew all|add slots/i);
  });

  it("opens the Multi-listing tab from 'Need 5 or more?' and moves with the arrow keys", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing />);

    fireEvent.click(screen.getByRole("button", { name: "Need 5 or more?" }));
    const multi = screen.getByRole("tab", { name: "Multi-listing" });
    expect(multi).toHaveAttribute("aria-selected", "true");
    // The link disappears with the Individual panel, so focus moves to the tab.
    expect(multi).toHaveFocus();
    // Only the rendered (selected) panel is named by aria-controls.
    expect(multi).toHaveAttribute("aria-controls", screen.getByRole("tabpanel").id);
    expect(screen.getByRole("tab", { name: "Individual" })).not.toHaveAttribute("aria-controls");

    fireEvent.keyDown(screen.getByRole("tab", { name: "Multi-listing" }), { key: "ArrowRight" });
    const individual = screen.getByRole("tab", { name: "Individual" });
    expect(individual).toHaveAttribute("aria-selected", "true");
    expect(individual).toHaveFocus();
    expect(screen.getByTestId("retail-offer-month")).toBeInTheDocument();
  });

  it("adds a Business Sponsors tab with the published programme fees", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing showSponsors />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Individual",
      "Multi-listing",
      "Business Sponsors",
    ]);
    fireEvent.keyDown(tabs[0]!, { key: "End" });
    expect(screen.getByRole("tab", { name: "Business Sponsors" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    const panel = screen.getByRole("tabpanel");
    for (const row of SPONSOR_PROGRAMME_PRICES) {
      const card = within(panel).getByTestId(`sponsor-offer-${row.capacity}`);
      expect(within(card).getByTestId("retail-offer-price").textContent).toBe(
        formatPlanPrice(row.price90Cents)
      );
      expect(card).toHaveTextContent("for 90 days");
      expect(card.textContent).toContain(`${formatPlanPrice(row.price180Cents)} for 180 days`);
      expect(card).toHaveTextContent(`A free profile for up to ${row.capacity} businesses`);
      expect(within(card).getByRole("link", { name: "Request a proposal" })).toHaveAttribute(
        "href",
        "/contact?topic=organisation_proposal"
      );
    }
    const custom = within(panel).getByTestId("sponsor-offer-custom");
    expect(custom).toHaveTextContent("More than 250 businesses");
    expect(within(custom).getByTestId("retail-offer-price")).toHaveTextContent("Price on request");
    expect(within(panel).getByRole("link", { name: "What a programme includes" })).toHaveAttribute(
      "href",
      "/advertise#programmes"
    );
    // Nothing the sponsor offer does not include.
    expect(panel.textContent).not.toMatch(/site visit|guarantee|B-BBEE/i);
  });

  it("shows the sponsor programme as price on request while package prices are not published", () => {
    render(<PricingOffers offers={offers} onSale showMultiListing={false} showSponsors />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Individual",
      "Business Sponsors",
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "Business Sponsors" }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByTestId("retail-offer-price")).toHaveTextContent("Price on request");
    expect(within(panel).getByRole("link", { name: "Request a proposal" })).toHaveAttribute(
      "href",
      "/contact?topic=organisation_proposal"
    );
    for (const row of SPONSOR_PROGRAMME_PRICES)
      expect(panel.textContent).not.toContain(formatPlanPrice(row.price90Cents));
  });
});
