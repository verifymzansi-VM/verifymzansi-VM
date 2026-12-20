import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ListingDetailPage from "./page";

const {
  mockNotFound,
  listingDetail,
  publicDetail,
  readCollection,
  storefrontSeller,
  readAffiliations,
} = vi.hoisted(() => ({
  mockNotFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  listingDetail: vi.fn(),
  publicDetail: vi.fn(),
  readCollection: vi.fn(),
  storefrontSeller: vi.fn(async () => null),
  readAffiliations: vi.fn(async () => []),
}));

vi.mock("@/lib/foundation/marketplace-server", () => ({
  restoredListingDetail: listingDetail,
  restoredPublicDetail: publicDetail,
  restoredStorefrontSeller: storefrontSeller,
}));
vi.mock("@/lib/foundation/public-business-affiliations", () => ({
  readRestoredBusinessAffiliations: readAffiliations,
}));
vi.mock("@/lib/foundation/marketplace-read", () => ({ readRestoredCollection: readCollection }));
vi.mock("@/lib/foundation/server-public", () => ({ foundationServerPublicApi: () => "api" }));
vi.mock("next/navigation", () => ({ notFound: mockNotFound }));
vi.mock("@/components/layout/header", () => ({
  Header: () => <header>Header</header>,
}));
vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer>Footer</footer>,
}));
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock("@/components/listings/listing-detail-content", () => ({
  ListingDetailContent: ({
    listing,
    seller,
    similarListingsSlot,
  }: {
    listing: { title: string; attributes?: Record<string, unknown> | null };
    seller: { display_name?: string | null } | null;
    similarListingsSlot?: React.ReactNode;
  }) => (
    <div>
      <div>Listing Detail Mock</div>
      <div>{listing.title}</div>
      <div>{seller?.display_name ?? "No seller"}</div>
      {listing.attributes?.brand ? <div>Brand {String(listing.attributes.brand)}</div> : null}
      {similarListingsSlot}
    </div>
  ),
  SimilarListingsSection: ({ similarItems }: { similarItems: Array<{ title: string }> }) => (
    <div>
      <div>Similar count: {similarItems.length}</div>
      {similarItems[0] ? <div>{similarItems[0].title}</div> : null}
    </div>
  ),
}));

describe("ListingDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the listing detail content with seller and similar listing context", async () => {
    listingDetail.mockResolvedValue({
      id: "listing-1",
      owner_id: "",
      title: "Used iPhone 15",
      description: "Clean phone in excellent condition.",
      status: "live",
      price_cents: 150000,
      price_negotiable: true,
      category: "electronics",
      attributes: { brand: "Apple" },
      photos: [],
      contact_methods: ["call"],
      location_province: "Gauteng",
      location_city: "Johannesburg",
    });
    publicDetail.mockResolvedValue({
      seller: { public_name: "Nomsa Seller", identity_verified: true },
    });
    readCollection.mockResolvedValue({
      rows: [
        { id: "listing-1", title: "Used iPhone 15" },
        {
          id: "listing-2",
          title: "Samsung Galaxy S24",
          price_cents: 120000,
          price_negotiable: false,
          condition: "used",
          photos: [],
          location_province: "Gauteng",
          location_city: "Johannesburg",
          category: "electronics",
          attributes: { brand: "Samsung" },
          created_at: "2026-03-08T00:00:00.000Z",
          boost_until: null,
          featured: false,
        },
      ],
      total: 2,
    });

    const element = await ListingDetailPage({ params: Promise.resolve({ id: "listing-1" }) });
    await act(async () => {
      render(element);
    });

    expect(screen.getByText("Listing Detail Mock")).toBeInTheDocument();
    expect(screen.getAllByText("Used iPhone 15")).toHaveLength(2);
    // Public names show the first name and surname initial.
    expect(screen.getByText("N. Seller")).toBeInTheDocument();
    expect(screen.getByText("Brand Apple")).toBeInTheDocument();
    // The current post is never offered as similar to itself.
    expect(await screen.findByText("Similar count: 1")).toBeInTheDocument();
    expect(screen.getByText("Samsung Galaxy S24")).toBeInTheDocument();
    expect(readCollection).toHaveBeenCalledWith("api", "listings", expect.any(URLSearchParams), {
      withEngagement: false,
    });
    expect(String(readCollection.mock.calls[0][2])).toBe("category=electronics&limit=5");
  });

  describe("search-engine offer price", () => {
    const offerOf = async (fields: Record<string, unknown>) => {
      listingDetail.mockResolvedValue({
        id: "listing-9",
        owner_id: "",
        title: "Item",
        description: "Description",
        status: "live",
        category: "electronics",
        photos: [],
        ...fields,
      });
      publicDetail.mockResolvedValue(null);
      readCollection.mockResolvedValue({ rows: [], total: 0 });
      const { container } = render(
        await ListingDetailPage({ params: Promise.resolve({ id: "listing-9" }) })
      );
      const script = container.querySelector('script[type="application/ld+json"]');
      return JSON.parse(script?.textContent ?? "{}").offers;
    };

    it("leaves the price out for a Price on request post", async () => {
      expect(await offerOf({ price_mode: "on_request", price_cents: null })).toBeUndefined();
    });

    it("keeps price 0 for a Free post", async () => {
      expect(await offerOf({ price_mode: "free", price_cents: 0 })).toMatchObject({ price: "0" });
    });

    it("states the amount for an amount post", async () => {
      expect(await offerOf({ price_mode: "amount", price_cents: 150000 })).toMatchObject({
        price: "1500.00",
      });
    });
  });

  it("reads the storefront and organisation tags with the post, not after it", async () => {
    let finishPostRead!: (value: unknown) => void;
    listingDetail.mockReturnValue(new Promise((resolve) => (finishPostRead = resolve)));
    publicDetail.mockResolvedValue(null);
    readCollection.mockResolvedValue({ rows: [], total: 0 });
    const rendering = ListingDetailPage({ params: Promise.resolve({ id: "listing-7" }) });
    await vi.waitFor(() => expect(storefrontSeller).toHaveBeenCalledWith("listing-7"));
    await vi.waitFor(() => expect(readAffiliations).toHaveBeenCalledWith("api", ["listing-7"]));
    // Similar posts need the post's category, so they wait for it.
    expect(readCollection).not.toHaveBeenCalled();
    finishPostRead({ id: "listing-7", owner_id: "", title: "Bike", category: "sport", photos: [] });
    render(await rendering);
    expect(screen.getByText("Listing Detail Mock")).toBeInTheDocument();
    expect(storefrontSeller).toHaveBeenCalledTimes(1);
  });

  it("calls notFound when the listing is missing", async () => {
    listingDetail.mockResolvedValue(null);

    await expect(
      ListingDetailPage({ params: Promise.resolve({ id: "missing-listing" }) })
    ).rejects.toThrow("notFound");
    expect(readCollection).not.toHaveBeenCalled();
  });
});
