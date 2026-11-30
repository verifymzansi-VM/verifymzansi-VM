/**
 * @vitest-environment jsdom
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type * as HiddenFeatures from "@/lib/hidden-features";

// These tests check the view and like display with SHOW_ENGAGEMENT_TOTALS
// switched off, the branch kept for turning it off again. It is on in production (owner's decision of 22 November 2026).
vi.mock("@/lib/hidden-features", async (importOriginal) => ({
  ...(await importOriginal<typeof HiddenFeatures>()),
  SHOW_ENGAGEMENT_TOTALS: false,
}));

const { listingDetailClientState } = vi.hoisted(() => ({
  listingDetailClientState: {
    shouldThrow: true,
    lastProps: null as null | Record<string, unknown>,
  },
}));

vi.mock("next/image", () => ({
  default: ({ src, alt, ...props }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...props} />
  ),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("lucide-react", () => ({
  ArrowRight: () => <span data-testid="icon-arrow-right" />,
  Building2: () => <span data-testid="icon-building" />,
  IdCard: () => <span data-testid="icon-id-card" />,
  Calendar: () => <span data-testid="icon-calendar" />,
  Eye: () => <span data-testid="icon-eye" />,
  Globe: () => <span data-testid="icon-globe" />,
  MapPin: () => <span data-testid="icon-map-pin" />,
  ShieldCheck: () => <span data-testid="icon-shield-check" />,
}));

vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock("@/components/ui/separator", () => ({
  Separator: () => <hr />,
}));

vi.mock("@/components/trust/trust-badge", () => ({
  TrustBadge: () => <span data-testid="trust-badge" />,
}));

vi.mock("@/components/listings/listing-card", () => ({
  ListingCard: () => <div data-testid="listing-card" />,
}));

vi.mock("@/app/listing/[id]/client", () => ({
  ListingDetailClient: (props: Record<string, unknown>) => {
    listingDetailClientState.lastProps = props;
    if (listingDetailClientState.shouldThrow) {
      throw new Error("Media render crash");
    }
    return <div data-testid="listing-detail-client" />;
  },
}));

vi.mock("@/app/listing/[id]/listing-contact-actions", () => ({
  ListingContactActions: () => <div data-testid="contact-actions" />,
}));

vi.mock("@/lib/constants/trust-scale", () => ({
  computeTrustLevel: () => null,
}));

vi.mock("@/lib/account/compat", () => ({
  readOwnerId: () => null,
}));

vi.mock("@/lib/utils/format", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  formatZAR: (value: number) => `R ${value}`,
}));

vi.mock("@/lib/constants/categories", () => ({
  CATEGORIES: [],
}));

vi.mock("@/lib/constants/listing-condition", () => ({
  getListingConditionLabel: (value: string) => value,
}));

const { ListingDetailContent } = await import("@/components/listings/listing-detail-content");

describe("ListingDetailContent", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    listingDetailClientState.shouldThrow = true;
    listingDetailClientState.lastProps = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders media fallback when ListingDetailClient throws", () => {
    render(
      <ListingDetailContent
        listing={{
          id: "listing-1",
          owner_id: "owner-1",
          title: "Test listing",
          description: "Test description",
          price_cents: 12300000,
          price_negotiable: false,
          category: "jobs_services",
          condition: "like_new",
          attributes: null,
          photos: [],
          videos: [],
          video_thumbnail: null,
          logo_url: null,
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          location_suburb: null,
          location_address: null,
          contact_methods: ["call"],
          created_at: new Date().toISOString(),
        }}
        seller={{
          display_name: "You",
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          account_verification_status: null,
        }}
        showContactActions={false}
        showSimilarListings={false}
      />
    );

    expect(screen.getByText("Image failed to load")).toBeTruthy();
  });

  // Roadmap M2.8: views are not stored by the live backend, so no count is shown.
  it("shows no view count, even after a recorded detail-page view", async () => {
    listingDetailClientState.shouldThrow = false;

    render(
      <ListingDetailContent
        listing={{
          id: "listing-2",
          owner_id: "owner-1",
          title: "Viewed listing",
          description: "Test description",
          price_cents: 12300000,
          price_negotiable: false,
          category: "jobs_services",
          condition: "like_new",
          attributes: null,
          photos: [],
          videos: [],
          video_thumbnail: null,
          logo_url: null,
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          location_suburb: null,
          location_address: null,
          contact_methods: ["call"],
          created_at: new Date().toISOString(),
          view_count: 7,
        }}
        seller={null}
        showContactActions={false}
        showSimilarListings={false}
      />
    );

    expect(screen.getAllByText("Viewed listing").length).toBeGreaterThan(0);
    expect(screen.queryByText(/views?$/)).toBeNull();
    expect(listingDetailClientState.lastProps?.onViewRecorded).toBeTypeOf("function");

    await act(async () => {
      (listingDetailClientState.lastProps?.onViewRecorded as (() => void) | undefined)?.();
    });

    expect(screen.queryByText(/views?$/)).toBeNull();
  });

  it("renders review mode without public contact actions", () => {
    listingDetailClientState.shouldThrow = false;

    const { container } = render(
      <ListingDetailContent
        listing={{
          id: "listing-3",
          owner_id: "owner-1",
          title: "Preview listing",
          description: "Review mode preview",
          price_cents: 456000,
          price_negotiable: false,
          category: "jobs_services",
          condition: "like_new",
          attributes: { brand: "Apple" },
          photos: [],
          videos: [],
          video_thumbnail: null,
          logo_url: null,
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          location_suburb: null,
          location_address: null,
          contact_methods: ["call"],
          created_at: new Date().toISOString(),
        }}
        seller={{
          display_name: "You",
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          account_verification_status: null,
        }}
        showContactActions={false}
        showSimilarListings={false}
        layoutMode="review"
      />
    );

    expect(container.querySelector('article[data-layout-mode="review"]')).toBeTruthy();
    expect(screen.queryByTestId("contact-actions")).toBeNull();
    expect(screen.getByText("Preview mode")).toBeTruthy();
  });

  it("shows the brand logo as the seller avatar, through the media proxy", () => {
    listingDetailClientState.shouldThrow = false;

    const { container } = render(
      <ListingDetailContent
        listing={{
          id: "listing-4",
          owner_id: "owner-1",
          title: "Logo listing",
          description: "Logo preview",
          price_cents: 456000,
          price_negotiable: false,
          category: "jobs_services",
          condition: "like_new",
          attributes: { brand: "Apple" },
          photos: [],
          videos: [],
          video_thumbnail: null,
          logo_url: "https://media.verifymzansi.com/media/listing/logo.jpg",
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          location_suburb: null,
          location_address: null,
          contact_methods: ["call"],
          created_at: new Date().toISOString(),
        }}
        seller={null}
        showContactActions={false}
        showSimilarListings={false}
      />
    );

    // The logo sits beside the seller name, so it is decorative there.
    expect(
      container.querySelector('img[src="/api/media/serve/media/listing/logo.jpg"]')
    ).toHaveAttribute("alt", "");
    expect(screen.queryByText("Shown on the marketplace card and detail page")).toBeNull();
  });

  // Item 17b: a listing in a checked business's storefront names the business,
  // with its logo, or its initials when it has none (owner decision 6).
  it.each([null, "https://media.verifymzansi.com/media/business/logo.png"])(
    "names the storefront's business, its patches and a link to its stock (logo %s)",
    (logoUrl) => {
      listingDetailClientState.shouldThrow = false;
      const { container } = render(
        <ListingDetailContent
          listing={{
            id: "listing-5",
            owner_id: "owner-1",
            title: "Demo bakkie 2.4 GD-6",
            description: "A synthetic bakkie",
            price_cents: 28990000,
            price_negotiable: false,
            category: "vehicles",
            condition: "good",
            attributes: { year: 2019 },
            photos: [],
            videos: [],
            video_thumbnail: null,
            logo_url: null,
            location_province: "KwaZulu-Natal",
            location_city: "Richards Bay",
            location_suburb: null,
            location_address: null,
            contact_methods: ["call"],
            created_at: new Date().toISOString(),
          }}
          seller={{
            display_name: "Thando D.",
            location_province: "KwaZulu-Natal",
            location_city: "Richards Bay",
            account_verification_status: "verified",
            phone: null,
          }}
          sellerBusiness={{
            id: "11111111-1111-4111-8111-111111111111",
            name: "Sample Motors",
            logoUrl,
            seeAllLabel: "See all 18 cars",
            cipcCheckedAt: "2026-11-02T10:00:00.000Z",
          }}
          showContactActions={false}
          showSimilarListings={false}
        />
      );

      expect(screen.getByText("Sample Motors")).toBeInTheDocument();
      if (logoUrl) {
        expect(
          container.querySelector('img[src="/api/media/serve/media/business/logo.png"]')
        ).toHaveAttribute("alt", "");
        expect(screen.queryByText("SM")).toBeNull();
      } else expect(screen.getByText("SM")).toBeInTheDocument();
      expect(screen.queryByText("Thando D.")).toBeNull();
      // Small patches after the name: the names are the patch buttons' accessible names.
      expect(screen.getByRole("button", { name: /^CIPC registered/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /See all 18 cars/ })).toHaveAttribute(
        "href",
        "/mzansi-business/11111111-1111-4111-8111-111111111111#stock"
      );
    }
  );

  // Roadmap M10.6: the showroom card's caption on the main photo (phones).
  it.each([
    {
      name: "an amount, negotiable",
      listing: { price_cents: 145_000, price_negotiable: true, category: "home_lifestyle" },
      eyebrow: "R1 450 · Negotiable",
    },
    {
      name: "a free item, never negotiable",
      listing: { price_cents: null, price_mode: "free", price_negotiable: true, category: null },
      eyebrow: "Free",
    },
    {
      name: "on request",
      listing: {
        price_cents: null,
        price_mode: "on_request",
        price_negotiable: false,
        category: null,
      },
      eyebrow: "Price on request",
    },
    {
      name: "a job without a salary, never negotiable",
      listing: { price_cents: null, price_negotiable: true, category: "jobs_services" },
      eyebrow: "Salary not provided",
    },
  ])("gives the main photo the card's caption: $name", ({ listing, eyebrow }) => {
    listingDetailClientState.shouldThrow = false;
    render(
      <ListingDetailContent
        listing={{
          id: "listing-caption",
          owner_id: "owner-1",
          title: "Caption listing",
          description: null,
          condition: null,
          attributes: null,
          photos: ["https://media.verifymzansi.com/media/listing/photo.jpg"],
          videos: [],
          video_thumbnail: null,
          logo_url: null,
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          location_suburb: "Meerensee",
          contact_methods: ["call"],
          created_at: new Date().toISOString(),
          ...listing,
        }}
        seller={null}
        showContactActions={false}
        showSimilarListings={false}
      />
    );

    expect(listingDetailClientState.lastProps?.caption).toEqual({
      eyebrow,
      location: "Richards Bay",
      logoUrl: null,
    });
  });
});
