import type { BusinessDetails, PrimaryOrderChannel, WalkInPolicy } from "@/types/business-details";
import { VISITOR_FEATURES, type PAYMENT_METHODS } from "@/lib/forms/business-choices";

/**
 * Read-only display labels and predicates for business detail pages, kept free
 * of form validation, phone-number parsing, and field-schema definitions so
 * public detail routes do not bundle form authoring code.
 */

export const WALK_IN_POLICY_LABELS: Record<WalkInPolicy, string> = {
  walk_ins_welcome: "Walk-ins welcome",
  appointments_preferred: "Appointments preferred",
  appointment_only: "Appointment only",
};

export const PRIMARY_ORDER_CHANNEL_LABELS: Record<PrimaryOrderChannel, string> = {
  website: "Website",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  marketplace: "Marketplace",
  phone: "Phone",
  email: "Email",
  other: "Other",
};

const DELIVERY_AVAILABLE_OPTIONS = new Set(["delivery", "nationwide"]);

export function hasBusinessDeliveryAvailable(
  deliveryOptions?: string[] | null,
  businessDetails?: BusinessDetails | null
): boolean {
  if ((deliveryOptions ?? []).some((option) => DELIVERY_AVAILABLE_OPTIONS.has(option))) {
    return true;
  }

  return (
    businessDetails?.type === "online_only" &&
    Array.isArray(businessDetails.delivery_regions) &&
    businessDetails.delivery_regions.length > 0
  );
}

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Plain labels for every payment method, in the order the forms show them. */
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  eft: "EFT / Bank transfer",
  snapscan: "SnapScan",
  capitec_pay: "Capitec Pay",
  zapper: "Zapper",
  card_machine: "Card machine",
  cash_on_delivery: "Cash on delivery",
  instant_eft: "Instant EFT",
  other: "Other",
};

export type VisitorFeature = (typeof VISITOR_FEATURES)[number];

export const VISITOR_FEATURE_LABELS: Record<VisitorFeature, string> = {
  parking: "Parking",
  wheelchair_access: "Wheelchair access",
  kid_friendly: "Kid-friendly",
};

export type WalkInPolicyValue = "walk_ins_welcome" | "appointments_preferred" | "appointment_only";

export interface VisitDetails {
  /** "" when not set. Older shops may hold the two appointment answers. */
  walkInPolicy: WalkInPolicyValue | "";
  visitorFeatures: VisitorFeature[];
}

const WALK_IN_VALUES = new Set(["walk_ins_welcome", "appointments_preferred", "appointment_only"]);
const VISIT_KEYS = new Set(["type", "walk_in_policy", "visitor_features"]);

/** The walk-in answer and visitor features stored in business_details. */
export function readVisitDetails(details: unknown): VisitDetails {
  const record = details && typeof details === "object" ? (details as Record<string, unknown>) : {};
  const policy = record.walk_in_policy;
  const features = Array.isArray(record.visitor_features) ? record.visitor_features : [];
  return {
    walkInPolicy:
      typeof policy === "string" && WALK_IN_VALUES.has(policy) ? (policy as WalkInPolicyValue) : "",
    visitorFeatures: VISITOR_FEATURES.filter((feature) => features.includes(feature)),
  };
}

/** True when business_details holds only the visit facts, not the older address details. */
export function isVisitOnlyDetails(details: unknown): boolean {
  return (
    !!details &&
    typeof details === "object" &&
    Object.keys(details).every((key) => VISIT_KEYS.has(key))
  );
}

export const BUSINESS_HOURS_GROUPS = [
  { key: "monFri", stored: "Mon_Fri", label: "Mon – Fri" },
  { key: "sat", stored: "Sat", label: "Saturday" },
  { key: "sun", stored: "Sun", label: "Sunday" },
  { key: "publicHolidays", stored: "Public_holidays", label: "Public holidays" },
] as const;
