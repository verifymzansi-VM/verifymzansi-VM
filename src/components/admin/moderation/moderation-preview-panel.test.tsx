import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ModerationPreviewPanel, type ModerationItem } from "./moderation-preview-panel";

vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));

vi.mock("@/components/ui/video-with-poster", () => ({
  VideoWithPoster: ({
    src,
    posterUrl,
    mediaFit,
  }: {
    src: string;
    posterUrl?: string;
    mediaFit?: string;
  }) => (
    <div
      data-testid="video-with-poster"
      data-src={src}
      data-poster-url={posterUrl ?? ""}
      data-media-fit={mediaFit ?? ""}
    />
  ),
}));

vi.mock("@/lib/utils/format", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  formatRelativeTime: () => "2 minutes ago",
  formatZARShort: (value: number) => `R ${value}`,
}));

const baseItem: ModerationItem = {
  id: "listing-1",
  title: "Toyota Hilux 2019",
  status: "pending_moderation",
  created_at: "2026-03-28T10:00:00.000Z",
  category: "vehicles",
  owner_id: "user-1",
  area: "MZANSI_MARKET",
  areaLabel: "Mzansi Market",
  itemType: "Listing",
  price_cents: 45000000,
  photos: [],
  videos: [],
};

const baseBusinessItem: ModerationItem = {
  id: "business-1",
  title: "Nomsa Beauty Studio",
  business_name: "Nomsa Beauty Studio",
  business_type: "mall_store",
  status: "pending_moderation",
  created_at: "2026-03-28T10:00:00.000Z",
  category: "health_beauty",
  owner_id: "user-2",
  area: "MZANSI_BUSINESS",
  areaLabel: "Mzansi Business",
  itemType: "Business",
};

describe("ModerationPreviewPanel", () => {
  it("uses a mobile-safe scroll container and responsive details grid", () => {
    const { container } = render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          attributes: {
            condition: "used",
            mileage: 123000,
            transmission: "manual",
          },
        }}
      />
    );

    expect(container.querySelector("div.h-full.min-h-0.overflow-auto")).toBeInTheDocument();
    expect(container.querySelector(".grid.grid-cols-1.sm\\:grid-cols-2")).toBeInTheDocument();
  });

  it("renders listing videos with a dedicated video player and video thumbnail poster", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          videos: ["https://bucket.r2.cloudflarestorage.com/listings/video-1.mp4"],
          video_thumbnail: "https://bucket.r2.cloudflarestorage.com/listings/video-thumb.jpg",
        }}
      />
    );

    expect(screen.getByTestId("video-with-poster")).toHaveAttribute(
      "data-src",
      "https://media.verifymzansi.com/listings/video-1.mp4"
    );
    expect(screen.getByTestId("video-with-poster")).toHaveAttribute(
      "data-poster-url",
      "/api/media/serve/listings/video-thumb.jpg"
    );
    expect(screen.getByTestId("video-with-poster")).toHaveAttribute("data-media-fit", "contain");
  });

  it("uses contain fitting for moderation video previews and photo thumbnails", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          photos: ["https://bucket.r2.cloudflarestorage.com/listings/photo-1.jpg"],
          videos: ["https://bucket.r2.cloudflarestorage.com/listings/video-1.mp4"],
          video_thumbnail: "https://bucket.r2.cloudflarestorage.com/listings/video-thumb.jpg",
        }}
      />
    );

    expect(screen.getByAltText(/image 1/i)).toHaveClass("object-contain");

    fireEvent.click(screen.getByAltText("Video thumbnail").closest("button")!);

    expect(screen.getByTestId("video-with-poster")).toHaveAttribute("data-media-fit", "contain");
  });

  it("keeps .mov moderation uploads classified as video instead of image", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          videos: ["https://bucket.r2.cloudflarestorage.com/listings/video-2.mov"],
          video_thumbnail: "https://bucket.r2.cloudflarestorage.com/listings/video-thumb-2.jpg",
        }}
      />
    );

    expect(screen.getByTestId("video-with-poster")).toHaveAttribute(
      "data-src",
      "https://media.verifymzansi.com/listings/video-2.mov"
    );
    expect(screen.queryByAltText(/image 1/i)).toBeNull();
  });

  it("falls back to first photo as the video poster when video_thumbnail is missing", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          photos: ["https://bucket.r2.cloudflarestorage.com/listings/photo-1.jpg"],
          videos: ["https://bucket.r2.cloudflarestorage.com/listings/video-3.mp4"],
          video_thumbnail: null,
        }}
      />
    );

    fireEvent.click(screen.getByAltText("Video thumbnail").closest("button")!);

    expect(screen.getByTestId("video-with-poster")).toHaveAttribute(
      "data-poster-url",
      "/api/media/serve/listings/photo-1.jpg"
    );
  });

  it("renders a rich business moderation view with location, contacts, and typed details", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          description: "Full-service beauty studio for hair, nails, and makeup.",
          location_city: "Johannesburg",
          location_province: "Gauteng",
          store_number: "L42",
          phone: "011 555 0101",
          whatsapp: "0720000000",
          email: "hello@nomsa.co.za",
          website: "https://nomsa.co.za",
          services_offered: ["Hair styling", "Nail care"],
          payment_methods_accepted: ["cash", "card"],
          delivery_options: ["delivery"],
          cover_photo: "https://bucket.r2.cloudflarestorage.com/businesses/cover.jpg",
          cover_video: "https://bucket.r2.cloudflarestorage.com/businesses/video.mp4",
          gallery_photos: [
            "https://bucket.r2.cloudflarestorage.com/businesses/gallery-1.jpg",
            "https://bucket.r2.cloudflarestorage.com/businesses/gallery-2.jpg",
          ],
          logo_url: "https://bucket.r2.cloudflarestorage.com/businesses/logo.jpg",
          business_details: {
            type: "mall_store",
            mall_name: "Maponya Mall",
            floor_or_wing: "Upper Level",
            nearest_entrance: "Entrance 3",
          },
        }}
      />
    );

    expect(screen.getByText("Nomsa Beauty Studio")).toBeInTheDocument();
    expect(screen.getByText("Mall Store")).toBeInTheDocument();
    expect(screen.getByText("Health, Beauty & Wellness")).toBeInTheDocument();
    expect(screen.getByText("Johannesburg, Gauteng")).toBeInTheDocument();
    expect(screen.getByText("011 555 0101")).toBeInTheDocument();
    expect(screen.getByText("Hair styling")).toBeInTheDocument();
    expect(screen.getByText("Maponya Mall")).toBeInTheDocument();
    expect(screen.getByText("Upper Level")).toBeInTheDocument();
    expect(screen.getByText("Business media")).toBeInTheDocument();
    expect(screen.getByText("Cover photo")).toBeInTheDocument();
    expect(screen.getByText("Promo video")).toBeInTheDocument();
    expect(screen.getByText("2 gallery photos")).toBeInTheDocument();
    expect(screen.getByTestId("business-logo-panel")).toBeInTheDocument();
    expect(screen.getByAltText("Nomsa Beauty Studio logo")).toBeInTheDocument();
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
  });

  it("shows a compact empty state when a claimed business has no media", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          foundation: { expectedRevision: 2, claimGeneration: "1", claimNonce: "x" },
          cover_photo: null,
          cover_video: null,
          gallery_photos: [],
          logo_url: null,
        }}
      />
    );

    expect(screen.getByTestId("business-media-empty-state")).toBeInTheDocument();
    expect(screen.getByText("No business visuals submitted")).toBeInTheDocument();
    expect(screen.getByText("No cover photo")).toBeInTheDocument();
    expect(screen.getByText("No logo")).toBeInTheDocument();
    expect(screen.queryByTestId("business-logo-panel")).not.toBeInTheDocument();
  });

  it("renders mobile service business-specific review details", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          business_type: "mobile_service",
          category: "trade_maintenance",
          service_areas: { areas: ["Soweto", "Roodepoort"] },
          business_details: {
            type: "mobile_service",
            travel_radius_km: 25,
            emergency_callouts: true,
          },
        }}
      />
    );

    expect(screen.getByText("Mobile Service")).toBeInTheDocument();
    expect(screen.getByText("Building & Trade Services")).toBeInTheDocument();
    expect(screen.getByText("25 km")).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.getByText("Soweto")).toBeInTheDocument();
    expect(screen.getByText("Roodepoort")).toBeInTheDocument();
  });

  it("shows exactly which fields changed for a live listing edit request", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          isEditRequest: true,
          title: "Toyota Hilux 2019, low mileage",
          description: "Updated service history.",
          price_cents: 43000000,
          current_snapshot: {
            title: "Toyota Hilux 2019",
            description: "Original listing copy.",
            price_cents: 45000000,
          },
          change_summary: [
            {
              field: "title",
              label: "Title",
              before: "Toyota Hilux 2019",
              after: "Toyota Hilux 2019, low mileage",
            },
            {
              field: "description",
              label: "Description",
              before: "Original listing copy.",
              after: "Updated service history.",
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Changed fields")).toBeInTheDocument();
    expect(screen.getByText("2 updates")).toBeInTheDocument();
    expect(screen.getAllByText("Current").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Submitted").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Title").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Toyota Hilux 2019, low mileage").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Original listing copy.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Updated service history.").length).toBeGreaterThan(0);
  });

  it("shows exactly which fields changed for a live business edit request", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          isEditRequest: true,
          business_name: "Nomsa Beauty Studio Sandton",
          phone: "011 555 0102",
          current_snapshot: {
            business_name: "Nomsa Beauty Studio",
            phone: "011 555 0101",
          },
          change_summary: [
            {
              field: "business_name",
              label: "Business name",
              before: "Nomsa Beauty Studio",
              after: "Nomsa Beauty Studio Sandton",
            },
            {
              field: "phone",
              label: "Phone",
              before: "011 555 0101",
              after: "011 555 0102",
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Changed fields")).toBeInTheDocument();
    expect(screen.getByText("Business name")).toBeInTheDocument();
    expect(screen.getAllByText("Nomsa Beauty Studio Sandton").length).toBeGreaterThan(0);
    expect(screen.getAllByText("011 555 0101").length).toBeGreaterThan(0);
    expect(screen.getAllByText("011 555 0102").length).toBeGreaterThan(0);
  });

  it("renders submitted business gallery photos for tourism-area business edits", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          area: "PROMOTIONS_EVENTS",
          areaLabel: "Tourism & Events",
          itemType: "Business edit",
          isEditRequest: true,
          gallery_photos: ["https://bucket.r2.cloudflarestorage.com/businesses/new-gallery.jpg"],
          current_snapshot: {
            business_name: "Nomsa Beauty Studio",
            gallery_photos: [],
          },
          change_summary: [
            {
              field: "gallery_photos",
              label: "Gallery photos",
              before: "None",
              after: "1 photo",
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Business media")).toBeInTheDocument();
    expect(screen.getByText("1 gallery photo")).toBeInTheDocument();
    expect(screen.getByAltText(/Nomsa Beauty Studio - image 1/i)).toHaveAttribute(
      "src",
      "/api/media/serve/businesses/new-gallery.jpg"
    );
    expect(screen.queryByText("No media")).not.toBeInTheDocument();
  });

  it("makes an empty edit diff explicit instead of hiding the change section", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          isEditRequest: true,
          current_snapshot: {
            title: "Toyota Hilux 2019",
            description: undefined,
            price_cents: 45000000,
          },
          change_summary: [],
        }}
      />
    );

    expect(screen.getByText("Changed fields")).toBeInTheDocument();
    expect(screen.getByText("0 updates")).toBeInTheDocument();
    expect(screen.getByText(/No field-level differences were detected/i)).toBeInTheDocument();
  });
});

describe("ModerationPreviewPanel copy facts", () => {
  const source = "11111111-1111-4111-8111-111111111111";

  it("links a live source", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          copy_facts: {
            copied_from: { id: source, title: "Demo bakkie", status: "live" },
          },
        }}
      />
    );
    expect(screen.getByRole("link", { name: /Demo bakkie/ })).toHaveAttribute(
      "href",
      `/listing/${source}`
    );
  });

  it("does not link a source that is not live, or one that was deleted", () => {
    const { unmount } = render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          copy_facts: {
            copied_from: { id: source, title: "Demo bakkie", status: "expired" },
          },
        }}
      />
    );
    expect(screen.getByText("Demo bakkie")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Demo bakkie/ })).toBeNull();
    expect(screen.getByText(/\(expired\)/)).toBeInTheDocument();
    unmount();
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          copy_facts: {
            copied_from: { id: source, title: null, status: "deleted" },
          },
        }}
      />
    );
    expect(screen.getByText("a post that has since been deleted")).toBeInTheDocument();
  });
});

describe("ModerationPreviewPanel video length", () => {
  it("shows each video's stored length next to the post kind's limit", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          videos: ["https://media.verifymzansi.com/media/clip.mp4"],
          video_lengths: { limitSeconds: 120, videos: [{ seconds: 95 }] },
        }}
      />
    );
    expect(screen.getByTestId("video-length-note")).toHaveTextContent(
      "Video length: 1 min 35 s (limit 2 minutes)"
    );
  });

  it("says when a video's length was not recorded, in a business review too", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          cover_video: "https://media.verifymzansi.com/media/promo.mp4",
          video_lengths: { limitSeconds: 60, videos: [{ seconds: null }] },
        }}
      />
    );
    expect(screen.getByTestId("video-length-note")).toHaveTextContent(
      "Video length: not recorded (limit 1 minute)"
    );
  });

  it("shows nothing without stored lengths", () => {
    render(<ModerationPreviewPanel item={baseItem} />);
    expect(screen.queryByTestId("video-length-note")).toBeNull();
  });

  it("shows an event in the event view with everything entered and real links", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          id: "event-1",
          title: "Jazz on the lawn",
          business_name: "Jazz on the lawn",
          contentType: "promotion",
          area: "PROMOTIONS_EVENTS",
          areaLabel: "Tourism & Events",
          itemType: "Event",
          category: "events",
          price_cents: 15000,
          start_date: "2026-12-12T16:00:00.000Z",
          end_date: "2026-12-12T20:00:00.000Z",
          contact_methods: ["call", "form"],
          event_details: {
            event_type: "festival_concert",
            venue_name: "Botanical Gardens",
            doors_open: "17:30",
            age_restriction: "18_plus",
            refund_policy: "no_refunds",
            social_links: { youtube: "https://youtube.com/@jazz" },
          },
        }}
      />
    );
    expect(screen.queryByText("Business media")).toBeNull();
    expect(screen.getByText("Festival / Concert")).toBeInTheDocument();
    expect(screen.getByText("Paid from R 15000")).toBeInTheDocument();
    expect(screen.getByText("17:30")).toBeInTheDocument();
    expect(screen.getByText("Botanical Gardens")).toBeInTheDocument();
    expect(screen.getByText("18+ (ID will be checked at the door)")).toBeInTheDocument();
    expect(screen.getByText("No refunds")).toBeInTheDocument();
    expect(screen.getByText("Call (verified number), VerifyMzansi inbox")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "YouTube" })).toHaveAttribute(
      "href",
      "https://youtube.com/@jazz"
    );
  });

  it("names the Market category plainly and lists the seller's answers", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseItem,
          business_name: "Red jacket",
          contentType: "listing",
          category: "clothing_accessories",
          attributes: { size: "M", gender: "women" },
          website: "https://shop.example.co.za",
        }}
      />
    );
    expect(screen.getByText("Clothing & Accessories")).toBeInTheDocument();
    expect(screen.queryByText("clothing accessories")).toBeNull();
    expect(screen.getByText("M")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Website" })).toHaveAttribute(
      "href",
      "https://shop.example.co.za"
    );
  });

  it("shows a business's social links as real links with plain category and payment names", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          contentType: "business",
          category: "food_dining",
          payment_methods_accepted: ["zapper", "card_machine"],
          social_links: { facebook: "https://facebook.com/nomsa" },
          operating_hours: { Mon_Fri: "08:00 - 17:00" },
          business_details: null,
        }}
      />
    );
    expect(screen.getByText("Restaurants & Catering")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Facebook" })).toHaveAttribute(
      "href",
      "https://facebook.com/nomsa"
    );
    expect(screen.getByText("Zapper")).toBeInTheDocument();
    expect(screen.getByText("Card machine")).toBeInTheDocument();
  });

  it("lists an older tourism cancellation choice and says the price unit once", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...baseBusinessItem,
          contentType: "business",
          area: "PROMOTIONS_EVENTS",
          category: "tourism_hospitality",
          business_details: null,
          category_details: {
            price_from_cents: 45000,
            price_unit: "night",
            cancellation_policy: "strict",
          },
        }}
      />
    );
    expect(screen.getByText("Strict")).toBeInTheDocument();
    expect(screen.getAllByText(/per night/)).toHaveLength(1);
    expect(screen.queryByText("Price is:")).toBeNull();
  });
});

describe("ModerationPreviewPanel claim and price (findings 267, 270, 271)", () => {
  const claimed: ModerationItem = {
    ...baseItem,
    contentType: "listing",
    description: "A well kept bakkie with a full service history and new tyres.",
    location_city: "Durban",
    owner_name: "Thando D.",
    foundation: { expectedRevision: 2, claimGeneration: "1", claimNonce: "x" },
  };

  it("shows 'Claim to see details' for an unclaimed summary, never a made-up score", () => {
    render(<ModerationPreviewPanel item={baseItem} />);
    expect(screen.getByText("Claim to see details.")).toBeInTheDocument();
    expect(screen.queryByText(/\/100/)).not.toBeInTheDocument();
    expect(screen.queryByText("View as visitors will see it")).not.toBeInTheDocument();
  });

  it("says media is hidden until the claim, not that the post has none", () => {
    render(<ModerationPreviewPanel item={baseItem} />);
    expect(screen.getByText("Media hidden until you claim")).toBeInTheDocument();
    expect(screen.queryByText("No media")).not.toBeInTheDocument();
    render(<ModerationPreviewPanel item={claimed} />);
    expect(screen.getByText("No media")).toBeInTheDocument();
  });

  it("names the condition in words and links web addresses in the description", () => {
    render(
      <ModerationPreviewPanel
        item={{
          ...claimed,
          condition: "like_new",
          description: "Sneakers from https://instagram.com/conniem in box.",
        }}
      />
    );
    expect(screen.getByText("Like new")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://instagram.com/conniem" })).toHaveAttribute(
      "target",
      "_blank"
    );
  });

  it("shows the poster's short name and the visitor preview link once claimed", () => {
    render(<ModerationPreviewPanel item={claimed} />);
    expect(screen.queryByText("Claim to see details.")).not.toBeInTheDocument();
    expect(screen.getByText("Thando D.")).toBeInTheDocument();
    expect(screen.queryByText(/user-1/)).not.toBeInTheDocument();
    expect(screen.getByText("View as visitors will see it").closest("a")).toHaveAttribute(
      "href",
      "/admin/moderation/preview/listing-1"
    );
  });

  it("shows Free and Price on request without asking for a price", () => {
    for (const [mode, words] of [
      ["free", "Free"],
      ["on_request", "Price on request"],
    ] as const) {
      const { unmount } = render(
        <ModerationPreviewPanel item={{ ...claimed, price_mode: mode, price_cents: null }} />
      );
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(screen.queryByText(/valid price/i)).not.toBeInTheDocument();
      unmount();
    }
  });

  it("shows the full address the poster entered", () => {
    render(
      <ModerationPreviewPanel
        item={{ ...claimed, location_address: "12 Kloof Road", location_town: "Westville" }}
      />
    );
    expect(screen.getByText(/12 Kloof Road, Westville, Durban/)).toBeInTheDocument();
  });
});
