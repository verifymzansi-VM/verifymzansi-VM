// The public site must not promise what the Terms (posting-v9) or the live
// product do not: paid add-ons were removed (item 37), and the free first post is described as
// the Terms' "Free first post & visibility" section describes it.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { BillingFaq } from "@/components/billing/billing-faq";
import { PricingOffers } from "@/components/billing/pricing-offers";
import { INDIVIDUAL_SLOT_LIMIT, POSTS_PER_SLOT_PER_30_DAYS } from "@/lib/billing/slot-checkout";
import postingTermsV9 from "@/lib/legal/terms-documents/posting-v9.json";
import { TrialPolicy } from "@/components/billing/trial-policy";
import { getPlanFeatureItems, PLANS, RETAIL_OFFERS } from "@/lib/constants/pricing";

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/layout/header", () => ({ Header: () => null }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => null }));
vi.mock("@/components/analytics/analytics-impressions", () => ({
  AnalyticsImpressions: () => null,
}));

const sponsors = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("@/lib/organisations/sponsors", () => ({
  getPublicSponsors: async () => sponsors.list,
  organisationTypeLabel: () => "Chamber",
  sponsorArea: () => "Example District",
}));

describe("the free first post (Terms: Free first post & visibility)", () => {
  it("states the Terms' rules and no campaign or limited-places wording", () => {
    const { container } = render(<BillingFaq />);
    const text = container.textContent ?? "";

    expect(text).toContain("Once your ID has been reviewed, your first post is free for 7 days");
    expect(text).toContain("The 7 days start when we approve the post, not when you submit it.");
    expect(text).toContain("The free post is available once per ID-reviewed person.");
    expect(text).toContain("deleting the post or your account does not reset it");
    expect(text).toContain("A rejected post does not use the free post");
    expect(text).toContain("Only one post at a time can wait for the free post.");
    expect(text).toContain("the post uses that slot instead and your free post stays unused");
    expect(text).toContain("A sponsored place, or a free post we grant you, counts as your");
    expect(text).not.toMatch(
      /Campaign availability|frees the space for another member|location verification|one free programme/
    );
  });

  it("says one free post per ID-reviewed person on the free post card", () => {
    render(<TrialPolicy />);
    expect(screen.getByText("One per ID-reviewed person.")).toBeInTheDocument();
  });
});

describe("paid add-ons (removed, item 37)", () => {
  it("are not listed on the plan cards or in the plan features", () => {
    const { container } = render(
      <PricingOffers
        offers={RETAIL_OFFERS.map((offer) => ({ ...offer, planIds: {} as never }))}
        onSale
        renewalNote
      />
    );
    expect(container.textContent).not.toMatch(/Urgent|Boost|Featured|add-on/i);
    for (const plan of PLANS) {
      expect(
        getPlanFeatureItems(plan, { includeDisabled: true })
          .map((i) => i.text)
          .join(" ")
      ).not.toMatch(/Urgent|add-on/i);
    }
  });
});

describe("the pricing page's offers (Terms: Pricing)", () => {
  const terms = JSON.stringify(postingTermsV9);
  const offers = RETAIL_OFFERS.map((offer) => ({
    ...offer,
    planIds: { MZANSI_MARKET: "p", MZANSI_BUSINESS: "p", PROMOTIONS_EVENTS: "p" },
  }));

  it("states only what the Terms say about Individual slots and free events", () => {
    const { container } = render(<PricingOffers offers={offers} onSale />);
    const text = container.textContent ?? "";

    // Prices and terms.
    expect(terms).toContain(
      "Individual slots cost R69 per slot for each 30 days: R69 for 30 days, R207 for 90 days or R414 for 180 days."
    );
    for (const price of ["R69", "R207", "R414"]) expect(text).toContain(price);
    // How many slots at a time.
    expect(terms).toContain(
      `You may hold 1 to ${INDIVIDUAL_SLOT_LIMIT} Individual slots at a time.`
    );
    expect(text).toContain(`Hold up to ${INDIVIDUAL_SLOT_LIMIT} slots at a time.`);
    // Fair use: posts going live per slot per 30 days.
    expect(terms).toContain(
      `each paid slot can take at most ${POSTS_PER_SLOT_PER_30_DAYS} posts going live in each 30-day period`
    );
    expect(text).toContain(`Up to ${POSTS_PER_SLOT_PER_30_DAYS} posts per 30 days`);
    // Any section.
    expect(terms).toContain(
      "An Individual slot can hold a post in any of the three posting areas."
    );
    expect(text).toContain("Market, Business or Tourism");
    // Free events.
    expect(terms).toContain("Events are free until the event ends");
    expect(text).toMatch(/live until the event ends/i);
    // Nothing on hold or not built.
    expect(text).not.toMatch(/Urgent|Boost|Featured|renews automatically|team/i);
  });
});

describe("the sponsor offer", () => {
  it("makes no 'first sponsors are joining' promise when none is listed", async () => {
    sponsors.list = [];
    const { default: SponsorsPage } = await import("@/app/sponsors/page");
    const { container } = render(await SponsorsPage());
    expect(container.textContent).not.toMatch(/are joining|Founding programmes open/);
    expect(screen.getByText("No Business Sponsors listed yet")).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Become a Business Sponsor" }).length
    ).toBeGreaterThan(0);
  });
});

describe("the pricing package block", () => {
  it("lists the three packages and states the package rules on the multi-listing card", async () => {
    const { EnterprisePricing } = await import("@/components/billing/enterprise-pricing");
    const { container } = render(<EnterprisePricing checkoutEnabled retailFromCents={6900} />);
    const text = container.textContent ?? "";
    expect(container.querySelector("#programme-prices")).not.toBeNull();
    expect(text).toMatch(/Three ways to advertise/);
    expect(text).toMatch(/From R500\s*for 30 days/);
    expect(text).toMatch(/From 5 slots at R100 per slot per 30 days, for 30, 90 or 180 days\./);
    expect(text).not.toMatch(/10 to 100/);
  });

  it("says nothing about Boost or Featured on the showroom help page", async () => {
    const { default: ShowroomHelpPage } = await import("@/app/help/showroom/page");
    const { container } = render(<ShowroomHelpPage />);
    expect(container.textContent).toMatch(
      /every live post gets an equal turn at the front of the showroom\./
    );
    expect(container.textContent).not.toMatch(/Boost|Featured/);
  });
});

describe("the Multi-listing package on Advertise", () => {
  it("uses the package rules (from 5 slots, R100 per slot per 30 days), not the old ones", async () => {
    vi.resetModules();
    vi.doMock("@/lib/commercial/plans", () => ({
      getCommercialCatalog: async () => ({
        retail: [],
        source: "database",
        onSale: false,
      }),
    }));
    vi.doMock("@/components/brand", async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      VerificationEmblem: () => null,
    }));
    const { default: AdvertisePage } = await import("@/app/advertise/page");
    const { container } = render(await AdvertisePage());
    const section = container.querySelector("#multi-listing");
    const text = section?.textContent ?? "";

    expect(text).toMatch(/From 5 slots at R100 per slot per 30 days, for 30, 90 or 180 days/);
    expect(text).toMatch(/Up to 4 posts going live per slot per 30 days/);
    expect(text).toMatch(/by invoice at the same price/);
    expect(text).not.toMatch(/administrators|written quote|10 to 100|From 10/);
    vi.doUnmock("@/lib/commercial/plans");
    vi.doUnmock("@/components/brand");
  });
});

describe("the multi-listing nudge", () => {
  it("states only the package rules on sale today (P4a): no team, adding later, renewal or invoice", async () => {
    const { MultiListingNudge } = await import("@/components/billing/multi-listing-nudge");
    const { container } = render(<MultiListingNudge emphasis="strong" />);
    const text = container.textContent ?? "";

    expect(text).toMatch(
      /A Multi-listing package keeps 5 to 250 posts live at the same time for 30, 90 or 180 days, at R100 per slot per 30 days\./
    );
    expect(text).not.toMatch(
      /10 to 100|lower price|administrators|team|later|renew|invoice|quote/i
    );
  });
});
