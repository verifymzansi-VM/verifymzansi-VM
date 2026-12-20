/* ══════════════════════════════════════════════════════════════
   Tourism & Events — TypeScript interfaces
   Stored in `category_details` JSONB (businesses) and
   `event_details` JSONB (promotions)
   ══════════════════════════════════════════════════════════════ */

/** Listing‐type picker on the create-tourism form */
export type TourismListingType = "tourism_business" | "event";

export interface TourismCategorySpecificFormFields {
  treatmentTypes: string[];
  activityTypes: string[];
  tourDuration: string;
  maxGroupSize: string;
  difficultyLevel: string;
  equipmentProvided: boolean;
  whatsIncluded: string;
  tourismAgeRestriction: string;
  servicesOffered: string[];
  tourismSpecializations: string[];
  guidedTours: boolean;
  audioGuide: boolean;
  visitDuration: string;
  vehicleTypes: string[];
  deliveryCollection: boolean;
  minDriverAge: string;
  insuranceIncluded: boolean;
  gpsAvailable: boolean;
}

/* ── Tourism Business (stored in businesses.category_details) ── */

export interface TourismCategoryDetails {
  /** Sub‐category key from TOURISM_SUBCATEGORIES */
  subcategory?: string;
  /** Older posts only: 1–5 star rating (the form keeps only TGCSA grading). */
  star_rating?: number;
  /** Total rooms / units available */
  number_of_rooms?: number;
  /** e.g. ["Single room", "Suite"] */
  accommodation_types?: string[];
  /** HH:mm format */
  check_in_time?: string;
  /** HH:mm format */
  check_out_time?: string;
  /** Older posts only: key from TOURISM_PRICE_RANGES (replaced by price_from_cents). */
  price_range?: string;
  /** "From R___" price in cents (whole number). */
  price_from_cents?: number;
  /** "night" | "person" | "unit" | "entry" */
  price_unit?: string;
  /* Stays: how many guests and rooms */
  sleeps?: number;
  bedrooms?: number;
  beds?: number;
  bathrooms?: number;
  /** Subset of "inverter_solar" | "generator" | "borehole" | "water_tanks" */
  backup_utilities?: string[];
  /** Attractions: free-text opening hours (max 120) */
  opening_hours?: string;
  /** Days before arrival for cancellation_policy "free_until_days" */
  cancellation_free_days?: number;
  /** Subset of TOURISM_AMENITIES */
  amenities?: string[];
  /** Subset of TOURISM_MEAL_OPTIONS */
  meal_options?: string[];
  /** Free‐text comma list, e.g. "English, Zulu, Afrikaans" */
  languages_spoken?: string;
  /**
   * "free_until_days" | "deposit_non_refundable" | "no_refunds"; older posts may
   * hold a key from TOURISM_CANCELLATION_POLICIES.
   */
  cancellation_policy?: string;
  /** External booking URL */
  booking_url?: string;
  pets_allowed?: boolean;
  smoking_allowed?: boolean;

  /* ── Spa & Wellness (Group B) ── */
  /** Subset of TOURISM_TREATMENT_TYPES */
  treatment_types?: string[];

  /* ── Tours & Safaris (Group C) ── */
  /** Subset of TOURISM_ACTIVITY_TYPES[subcategory] */
  activity_types?: string[];
  /** Key from TOURISM_TOUR_DURATIONS */
  tour_duration?: string;
  max_group_size?: number;
  /** Key from TOURISM_DIFFICULTY_LEVELS (adventure_activities only) */
  difficulty_level?: string;
  equipment_provided?: boolean;
  /** Free-text description of what's included */
  whats_included?: string;
  /** Key from TOURISM_AGE_RESTRICTIONS */
  age_restriction?: string;

  /* ── Travel Agency (Group D) ── */
  /** Subset of TOURISM_TRAVEL_SERVICES */
  services_offered?: string[];
  /** Subset of TOURISM_TRAVEL_SPECIALIZATIONS */
  specializations?: string[];

  /* ── Attractions & Sites (Group E) ── */
  guided_tours?: boolean;
  audio_guide?: boolean;
  /** Key from TOURISM_VISIT_DURATIONS */
  visit_duration?: string;

  /* ── Car Rental (Group F) ── */
  /** Subset of TOURISM_VEHICLE_TYPES */
  vehicle_types?: string[];
  delivery_collection?: boolean;
  min_driver_age?: number;
  insurance_included?: boolean;
  gps_available?: boolean;

  /* ── SA tourism additions ── */
  /** TGCSA grading, e.g. "3_star" */
  tgcsa_grading?: string;
  minimum_stay_nights?: number;
  /** e.g. "children_welcome" | "children_over_6" | "children_over_12" | "adults_only" */
  child_policy?: string;
  /** True when peak / off-peak seasonal pricing applies */
  seasonal_pricing?: boolean;
  /** Free-text list of nearby attractions */
  nearby_attractions?: string;
}

/* ── Event (stored in promotions.event_details) ── */

export interface TicketTier {
  name: string;
  /** Price in ZAR cents, null = free tier */
  price_cents: number | null;
}

export interface EventDetails {
  /** Key from EVENT_TYPES */
  event_type?: string;
  venue_name?: string;
  /** Max attendee capacity */
  venue_capacity?: number;
  /** Structured ticket pricing */
  ticket_tiers?: TicketTier[];
  /** External ticketing URL */
  tickets_url?: string;
  /** Organiser or event website */
  website?: string;
  /** The organiser's main button (see src/lib/business/main-action.ts). */
  action_order?: unknown;
  primary_action?: string;
  /** Google Maps link to the venue */
  map_directions?: string;
  /** Organiser social profiles */
  social_links?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    tiktok?: string;
    youtube?: string;
  };
  /** Key from EVENT_AGE_RESTRICTIONS */
  age_restriction?: string;
  /** Older posts only (no longer asked or shown). */
  dress_code?: string;
  /** Doors-open time, "HH:MM" */
  doors_open?: string;
  /** "full_until_days" | "only_if_cancelled" | "no_refunds" */
  refund_policy?: string;
  /** Days before the event for refund_policy "full_until_days" */
  refund_days?: number;
  /** Where tickets are sold: "online" | "door" | "both" */
  ticket_sales?: string;
  /** How the door takes payment when tickets are sold there */
  gate_payment?: string[];
  /** Performers / speakers / lineup */
  lineup?: string;
  parking_available?: boolean;
  /** Subset of EVENT_ACCESSIBILITY_OPTIONS */
  accessibility?: string[];
  food_drinks_available?: boolean;
  /** Guidance text: what attendees can bring */
  bring_your_own?: string;

  /* ── SA event additions ── */
  /** Older posts only (no longer asked or shown): "one_off" | "weekly" | "monthly" | "annual" */
  recurring?: string;
  /** "outdoor_rain_or_shine" | "moved_indoors" | "postponed" | "refunded" */
  rain_policy?: string;
  /** Free-text early-bird cutoff, e.g. "15 April 2026" */
  early_bird_deadline?: string;
  /** Older posts only (no longer asked or shown). */
  group_discount_available?: boolean;
}
