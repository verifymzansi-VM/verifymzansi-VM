import { describe, expect, it } from "vitest";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import type { ListingDetailRecord } from "@/components/listings/listing-detail-content";
import type { PromotionDetailRecord } from "@/components/listings/promotion-detail-content";
import { presentBusinessSlide, presentEventSlide, presentListingSlide } from "./presenters";

const engagement = { views: 3, likes: 1, viewerHasLiked: false };
const owner = {
  display_name: "Thandi Ntuli",
  account_verification_status: "verified",
  phone: "0821234567",
};

const listing: ListingDetailRecord = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "2019 BMW 320i",
  description: "Clean.",
  price_cents: 22_000_000,
  price_negotiable: true,
  category: "vehicles",
  condition: "good",
  attributes: { make: "BMW", model: "3 Series", year: 2019 },
  photos: ["https://media.verifymzansi.com/a.webp"],
  videos: ["https://media.verifymzansi.com/a.mp4"],
  video_thumbnail: null,
  location_province: "Gauteng",
  location_city: "Johannesburg",
  location_suburb: null,
  location_address: null,
  contact_methods: ["form"],
  created_at: "2026-09-15T10:00:00Z",
};

const business = {
  id: "00000000-0000-4000-8000-000000000002",
  owner_id: "x",
  business_name: "Home Bakes",
  description: null,
  status: "live",
  business_type: "home_business",
  category: "food_beverage",
  subcategory: null,
  category_details: { contact_methods: ["call"] },
  logo_url: null,
  cover_photo: null,
  cover_video: null,
  video_thumbnail: null,
  gallery_photos: [],
  location_province: "KwaZulu-Natal",
  location_city: "Durban",
  location_town: null,
  location_address: null,
  social_links: {},
  phone: "0821234567",
  whatsapp: null,
  email: null,
  website: "javascript:alert(1)",
  store_number: null,
  map_directions: "https://maps.google.com/?q=my+house",
  business_details: null,
  services_offered: [],
  service_areas: null,
  operating_hours: { Mon_Fri: "08:00-17:00" },
  payment_methods_accepted: [],
  delivery_options: null,
} as unknown as BusinessDetailRecord;

const event: PromotionDetailRecord = {
  id: "00000000-0000-4000-8000-000000000003",
  owner_id: "y",
  business_id: null,
  title: "Jazz on the Lawn",
  description: "Live jazz.",
  promotion_type: "event",
  category: null,
  category_key: null,
  photos: [],
  videos: [],
  video_thumbnail: null,
  price_cents: null,
  price_negotiable: false,
  location_province: "KwaZulu-Natal",
  location_city: "Richards Bay",
  location_town: "Meerensee",
  location_address: null,
  contact_methods: ["form"],
  start_date: "2026-10-31T16:00:00Z",
  end_date: null,
  boost_until: null,
  featured_until: null,
  view_count: 0,
  created_at: "2026-09-01T00:00:00Z",
  event_details: {
    venue_name: "Pelican Island, Meerensee, Richards Bay",
    ticket_tiers: [
      { name: "General", price_cents: 15_000 },
      { name: "VIP", price_cents: 70_000 },
    ],
  },
};

describe("presentListingSlide", () => {
  it("never publishes a phone number the seller did not choose", () => {
    const slide = presentListingSlide(listing, owner, engagement);
    expect(slide.contact.phone).toBeNull();
    expect(slide.contact.whatsapp).toBeNull();
    expect(JSON.stringify(slide)).not.toContain("0821234567");
  });

  it("publishes the chosen methods", () => {
    const slide = presentListingSlide(
      { ...listing, contact_methods: ["call", "whatsapp"] },
      owner,
      engagement
    );
    // Numbers never enter a slide; the chosen methods are revealed on tap.
    expect(slide.contact.phone).toBeNull();
    expect(slide.contact.whatsapp).toBeNull();
    expect(slide.contact.revealable).toEqual({ phone: true, whatsapp: true });
    expect(JSON.stringify(slide)).not.toContain("0821234567");
  });

  it("puts videos first and shows price, negotiable and canonical link", () => {
    const slide = presentListingSlide(listing, owner, engagement);
    expect(slide.media.map((item) => item.kind)).toEqual(["video", "photo"]);
    expect(slide.headline.figure?.note).toBe("Negotiable");
    expect(slide.href).toBe(`/listing/${listing.id}`);
  });

  it("never shows a job without a salary as R0", () => {
    const slide = presentListingSlide(
      { ...listing, category: "jobs_services", price_cents: 0 },
      owner,
      engagement
    );
    expect(slide.headline.figure?.value).toBe("Salary not provided");
  });
});

describe("presentBusinessSlide", () => {
  it("uses the public map pin and drops unsafe links", () => {
    const slide = presentBusinessSlide(business, owner, [], engagement);
    const links = slide.right.find((section) => section.type === "links");
    expect(slide.mapUrl).toBe("https://maps.google.com/?q=my+house");
    expect(JSON.stringify(slide)).not.toContain("javascript:");
    expect(links).toBeUndefined();
    expect(slide.headline.hours).toEqual({ Mon_Fri: "08:00-17:00" });
    expect(slide.kind).toBe("business");
  });

  it("routes tourism stays to Tourism & Events with booking as the main action", () => {
    const slide = presentBusinessSlide(
      {
        ...business,
        business_type: "physical_store",
        category: "tourism_hospitality",
        category_details: { booking_url: "https://example.co.za/book", tgcsa_grading: "4_star" },
      } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    expect(slide.kind).toBe("tourism");
    expect(slide.href).toBe(`/tourism-events/${business.id}`);
    expect(slide.contact.cta?.href).toBe("https://example.co.za/book");
    expect(slide.headline.figure?.value).toBe("4-star graded");
  });
});

describe("presentBusinessSlide shows each fact once", () => {
  const shop = {
    ...business,
    business_type: "standalone_shop",
    category: "general_other",
    location_town: "Richards Bay",
    location_city: "Richards Bay",
    location_address: "9B Dollar Drive, Richards Bay Central",
    website: "Website:https://www.skytentsa.co.za",
    operating_hours: { Mon_Fri: "00:00 - 00:00", Sat: "08:00 - 13:00" },
    services_offered: ["Tent hire, gazebos; tables and chairs", "Tent hire"],
    business_details: {
      type: "standalone_shop",
      street_address: "9B Dollar Drive",
      suburb: "Richards Bay central",
      landmark: "Next to the Spar",
    },
  } as unknown as BusinessDetailRecord;

  it("drops repeated place names, address parts and services", () => {
    const slide = presentBusinessSlide(shop, owner, [], engagement);
    expect(slide.headline.meta[0]?.text).toBe("Richards Bay, KwaZulu-Natal");
    const location = slide.right.find((section) => section.id === "location");
    expect(location?.type === "rows" && location.rows.map((row) => row.label)).toEqual([
      "Address",
      "Landmark",
    ]);
    const services = slide.left.find((section) => section.id === "services");
    expect(services?.type === "chips" && services.items).toEqual([
      "Tent hire",
      "Gazebos",
      "Tables and chairs",
    ]);
  });

  it("shows Open 24 hours, By appointment and Public holidays from the new hours", () => {
    const always = presentBusinessSlide(
      { ...shop, operating_hours: { Open_24_hours: true } } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    expect(always.headline.hours).toEqual({
      Mon_Fri: "Open 24 hours",
      Sat: "Open 24 hours",
      Sun: "Open 24 hours",
    });
    const booked = presentBusinessSlide(
      {
        ...shop,
        operating_hours: {
          Mon_Fri: "08:00 - 17:00",
          Public_holidays: "Closed",
          By_appointment: true,
        },
      } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    expect(booked.headline.hours).toEqual({
      Mon_Fri: "08:00 - 17:00",
      Sat: "By appointment",
      Sun: "By appointment",
      Public_holidays: "Closed",
      By_appointment: true,
    });
  });

  it("reads equal opening and closing times as 24 hours and recovers a labelled link", () => {
    const slide = presentBusinessSlide(shop, owner, [], engagement);
    expect(slide.headline.hours).toEqual({ Mon_Fri: "Open 24 hours", Sat: "08:00 - 13:00" });
    expect(slide.website).toBe("https://www.skytentsa.co.za");
  });
});

describe("presentEventSlide", () => {
  it("leads with the lowest ticket price and keeps the venue line readable", () => {
    const slide = presentEventSlide(event, owner, null, engagement);
    expect(slide.headline.figure?.value).toBe("From R150");
    const location = slide.headline.meta.find((item) => item.icon === "location");
    expect(location?.text).toBe("Pelican Island, Meerensee, Richards Bay, KwaZulu-Natal");
    expect(slide.targetType).toBe("promotion");
    expect(slide.contact.phone).toBeNull();
  });

  it("shows the host business's verified position only for its known owner", () => {
    const host = {
      id: "00000000-0000-4000-8000-000000000009",
      business_name: "Host Kitchen",
      logo_url: null,
      owner_position_title: "Director",
      owner_verified_role: "director",
    };
    const owned = presentEventSlide(event, owner, { ...host, owner_id: "y" }, engagement);
    expect(owned.owner).toMatchObject({ name: "Host Kitchen", position: "Director" });
    // An unknown owner (the new backend hides owner ids) never matches.
    const hidden = { ...event, owner_id: "" } as PromotionDetailRecord;
    for (const owner_id of [null, ""]) {
      const slide = presentEventSlide(hidden, owner, { ...host, owner_id }, engagement);
      expect(slide.owner.href).toBe(`/mzansi-business/${host.id}`);
      expect(slide.owner).not.toHaveProperty("position");
    }
  });
});

describe("presenters: tourism From price and event entry details", () => {
  it("describes rentals with their own rate and driver information", () => {
    const slide = presentBusinessSlide(
      {
        ...business,
        description: "Rent a car",
        category: "tourism_hospitality",
        subcategory: "car_rental_tourism",
        category_details: {
          price_from_cents: 45000,
          price_unit: "vehicle_day",
          min_driver_age: 21,
          sleeps: 4,
        },
      } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    expect(slide.headline.figure?.value).toBe("From R450 per vehicle per day");
    expect(slide.left).toContainEqual(expect.objectContaining({ title: "About the rental" }));
    expect(JSON.stringify(slide.left)).toContain("Minimum driver age");
    expect(JSON.stringify(slide.left)).not.toContain("Sleeps");
  });

  it("leads a stay with its From price instead of the price band", () => {
    const slide = presentBusinessSlide(
      {
        ...business,
        business_type: "physical_store",
        category: "tourism_hospitality",
        category_details: { price_from_cents: 45000, price_unit: "night", sleeps: 4 },
      } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    expect(slide.headline.figure?.value).toBe("From R450 per night");
    const glance = slide.left.find((section) => section.id === "glance");
    const labels = glance?.type === "facts" ? glance.facts.map((fact) => fact.label) : [];
    expect(labels).toContain("Sleeps");
    expect(labels).not.toContain("Price");
  });

  it("shows doors, tickets, door payment, refunds and the ID line; drops removed fields", () => {
    const slide = presentEventSlide(
      {
        ...event,
        event_details: {
          ...event.event_details,
          age_restriction: "18_plus",
          doors_open: "17:30",
          ticket_sales: "both",
          gate_payment: ["cash"],
          refund_policy: "only_if_cancelled",
          dress_code: "Smart casual",
          recurring: "monthly",
          group_discount_available: true,
        },
      } as PromotionDetailRecord,
      owner,
      null,
      engagement
    );
    const know = slide.right.find((section) => section.id === "know");
    const rows = know?.type === "rows" ? know.rows : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        { label: "ID", value: "ID will be checked at the door" },
        { label: "Doors open", value: "17:30" },
        { label: "Tickets sold", value: "Online and at the door" },
        { label: "Pay at the door", value: "Cash" },
        { label: "Refunds", value: "Refund only if the event is cancelled" },
      ])
    );
    const labels = rows.map((row) => row.label);
    expect(labels).not.toContain("Dress code");
    expect(labels).not.toContain("Recurring");
    expect(labels).not.toContain("Group discounts");
  });

  it("routes extensionless foundation videos straight to R2 CDN across listing, business, and event slides", () => {
    const videoUrl =
      "https://media.verifymzansi.com/media/0f8fad5b-d9cb-469f-a165-70867728950e#light";
    const listingSlide = presentListingSlide({ ...listing, videos: [videoUrl] }, owner, engagement);
    const businessSlide = presentBusinessSlide(
      { ...business, cover_video: videoUrl } as unknown as BusinessDetailRecord,
      owner,
      [],
      engagement
    );
    const eventSlide = presentEventSlide(
      { ...event, videos: [videoUrl] } as PromotionDetailRecord,
      owner,
      null,
      engagement
    );

    expect(listingSlide.media[0]).toMatchObject({ kind: "video", url: videoUrl });
    expect(businessSlide.media[0]).toMatchObject({ kind: "video", url: videoUrl });
    expect(eventSlide.media[0]).toMatchObject({ kind: "video", url: videoUrl });
  });
});

describe("the action bar's main button on every slide", () => {
  it("Market: the seller's choice, else WhatsApp when they offer it, else nothing", () => {
    const withWhatsApp = { ...listing, contact_methods: ["call", "whatsapp", "form"] };
    expect(presentListingSlide(withWhatsApp, owner, engagement).mainAction).toMatchObject({
      action: "whatsapp",
      label: "WhatsApp",
    });
    const chosen = { ...withWhatsApp, primary_action: "website", website: "https://shop.co.za" };
    expect(presentListingSlide(chosen, owner, engagement).mainAction).toMatchObject({
      action: "website",
      label: "Visit website",
      href: "https://shop.co.za",
    });
    // A choice the listing cannot use (no website) falls back to the default.
    const unusable = { ...withWhatsApp, primary_action: "website" };
    expect(presentListingSlide(unusable, owner, engagement).mainAction?.action).toBe("whatsapp");
  });

  it("Business: food orders online when there is an order link; never a bad link", () => {
    const food = {
      ...business,
      category: "food_dining",
      category_details: { contact_methods: ["call"], order_url: "https://order.example.co.za" },
    } as unknown as BusinessDetailRecord;
    expect(presentBusinessSlide(food, owner, [], engagement).mainAction).toMatchObject({
      action: "order",
      label: "Order online",
      href: "https://order.example.co.za",
    });
    const app = {
      ...business,
      category_details: {
        primary_action: "app",
        app_store_url: "https://apps.apple.com/za/app/x/id1",
        play_store_url: "https://evil.example.com/app",
      },
    } as unknown as BusinessDetailRecord;
    expect(presentBusinessSlide(app, owner, [], engagement).mainAction).toMatchObject({
      action: "app",
      label: "Get the app",
      stores: { appStore: "https://apps.apple.com/za/app/x/id1", playStore: null },
    });
  });

  it("Events: Buy tickets when there is a tickets link", () => {
    const ticketed = {
      ...event,
      event_details: { ...event.event_details, tickets_url: "https://tickets.example.co.za" },
    };
    expect(presentEventSlide(ticketed, owner, null, engagement).mainAction).toMatchObject({
      action: "tickets",
      label: "Buy tickets",
      href: "https://tickets.example.co.za",
    });
    // No tickets link and no choice: the first way to reach the organiser (here
    // the enquiry form), so video mode's bar always has a main button.
    expect(presentEventSlide(event, owner, null, engagement).mainAction).toMatchObject({
      action: "enquiry",
    });
  });
});
