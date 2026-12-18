import type { FeedVertical } from "@/lib/feed/types";
import {
  mzansiBusinessShowroomBackground,
  mzansiMarketShowroomBackground,
  tourismEventsShowroomBackground,
} from "./showroom-backgrounds";
import type { ShowroomDecorativeBackground } from "./showroom-section-shell";

export interface CategoryShowroomChip {
  label: string;
  /** The list page with this filter set, ending at the listings. */
  href: string;
  shortcuts?: { label: string; href: string }[];
}

export interface CategoryShowroomContent {
  vertical: FeedVertical;
  /** The list page this welcome sits on. */
  path: string;
  eyebrow: string;
  headline: string;
  intro: string;
  chips: CategoryShowroomChip[];
  /** Phones and tablets without posts loaded: scrolls to the listings. */
  browseLabel: string;
  /** Desktop: opens the front live post in the post viewer. */
  exploreLabel: string;
  /** Phones and tablets: the main button, which opens the full-screen swipe view (Video mode). */
  swipeLabel: string;
  postLabel: string;
  postHref: string;
  background: ShowroomDecorativeBackground;
}

/** Where each page's listings start: Browse and the chips scroll here. */
export const CATEGORY_LISTINGS_ID = "listings";

function chip(path: string, label: string, query: string): CategoryShowroomChip {
  return { label, href: `${path}?${query}#${CATEGORY_LISTINGS_ID}` };
}

/**
 * The welcome each area page gives a first-time visitor: where they are, what
 * they will find and what they can do. Claims stay with what the site already
 * says (posters' IDs are reviewed).
 */
export const CATEGORY_SHOWROOMS = {
  market: {
    vertical: "market",
    path: "/mzansi-market",
    eyebrow: "Mzansi Market",
    headline: "Buy and sell with people near you.",
    intro:
      "Cars, property, phones, furniture and everyday goods from people whose ID we've reviewed.",
    chips: [
      chip("/mzansi-market", "Vehicles", "category=vehicles"),
      chip("/mzansi-market", "Property", "category=property"),
      chip("/mzansi-market", "Electronics", "category=electronics"),
      chip("/mzansi-market", "Home", "category=home_lifestyle"),
      chip("/mzansi-market", "Fashion", "category=clothing_accessories"),
      chip("/mzansi-market", "Jobs & services", "category=jobs_services"),
    ],
    browseLabel: "Browse listings",
    exploreLabel: "Explore listings",
    swipeLabel: "Swipe through listings",
    postLabel: "Sell something",
    postHref: "/post/create-listing",
    background: mzansiMarketShowroomBackground,
  },
  business: {
    vertical: "business",
    path: "/mzansi-business",
    eyebrow: "Mzansi Business",
    headline: "Find local businesses near you.",
    intro:
      "Shops, trades, services and professionals across South Africa — every profile is run by an ID-reviewed representative.",
    chips: [
      chip("/mzansi-business", "Food & dining", "category=food_dining"),
      chip("/mzansi-business", "Trades", "category=trade_maintenance"),
      chip("/mzansi-business", "Professional", "category=professional_services"),
      chip("/mzansi-business", "Beauty", "category=beauty_personal"),
      chip("/mzansi-business", "Health", "category=health_medical"),
      chip("/mzansi-business", "Auto", "category=automotive_services"),
    ],
    browseLabel: "Find a business",
    exploreLabel: "Explore profiles",
    swipeLabel: "Swipe through businesses",
    postLabel: "List your business",
    postHref: "/post/create-business",
    background: mzansiBusinessShowroomBackground,
  },
  tourism: {
    vertical: "tourism",
    path: "/tourism-events",
    eyebrow: "Tourism & Events",
    headline: "Discover where to go and what's on.",
    intro:
      "Stays, experiences, venues and live events across South Africa, from hosts and organisers whose ID we've reviewed.",
    chips: [
      {
        ...chip("/tourism-events", "Tourism", "tab=tourism"),
        shortcuts: [
          chip("/tourism-events", "Hotels", "tab=tourism&subcategory=hotel_resort"),
          chip("/tourism-events", "Guest houses", "tab=tourism&subcategory=guest_house_bnb"),
          chip("/tourism-events", "Car rentals", "tab=tourism&subcategory=car_rental_tourism"),
        ],
      },
      {
        ...chip("/tourism-events", "Events", "tab=events"),
        shortcuts: [
          chip("/tourism-events", "Concerts", "tab=events&event_type=festival_concert"),
          chip("/tourism-events", "Markets", "tab=events&event_type=market_expo"),
          chip("/tourism-events", "Sports", "tab=events&event_type=sports_event"),
        ],
      },
    ],
    browseLabel: "Browse tourism & events",
    exploreLabel: "Explore tourism & events",
    swipeLabel: "Swipe through tourism & events",
    postLabel: "Add your place or event",
    postHref: "/post/create-tourism",
    background: tourismEventsShowroomBackground,
  },
} as const satisfies Record<FeedVertical, CategoryShowroomContent>;
