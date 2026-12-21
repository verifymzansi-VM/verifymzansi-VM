import { mapPinHref, MAP_PIN_ERROR } from "@/lib/utils/map-pin";
import {
  BUSINESS_DETAILS_SECTIONS,
  coerceBusinessDetails,
  type BusinessDetailsFieldConfig,
} from "./business-type-details";
import type { BusinessDetails } from "@/types/business-details";
import type { BusinessType } from "@/types/enums";
import { isValidUserEnteredUrl } from "@/lib/utils/external-url";
import { businessNumber, WHATSAPP_NEEDS_MOBILE } from "@/lib/utils/phone";
import { PAYMENT_METHODS, VISITOR_FEATURES } from "./business-choices";
import {
  BUSINESS_HOURS_GROUPS,
  PAYMENT_METHOD_LABELS,
  VISITOR_FEATURE_LABELS,
  isVisitOnlyDetails,
  readVisitDetails,
  type VisitDetails,
  type VisitorFeature,
} from "@/lib/presentation/business-details-display";
export {
  BUSINESS_HOURS_GROUPS,
  PAYMENT_METHOD_LABELS,
  VISITOR_FEATURE_LABELS,
  isVisitOnlyDetails,
  readVisitDetails,
  type VisitDetails,
  type VisitorFeature,
};

export interface BusinessFormValues {
  businessType: BusinessType | "";
  businessDetails: BusinessDetails | null;
  storeNumber: string;
  mapDirections: string;
  phone: string;
  whatsapp: string;
  website: string;
  socialFacebook: string;
  socialInstagram: string;
  socialTwitter: string;
  socialTiktok: string;
  socialYoutube?: string;
}

function validateDetailsField(
  field: BusinessDetailsFieldConfig,
  value: unknown,
  errors: Record<string, string>
) {
  const path = `business_details.${field.name}`;

  if (field.required) {
    if (field.kind === "list" && (!Array.isArray(value) || value.length === 0)) {
      errors[path] = `${field.label} is required.`;
      return;
    }
    if (field.kind === "select" && typeof value !== "string") {
      errors[path] = `${field.label} is required.`;
      return;
    }
    if (field.kind !== "checkbox" && field.kind !== "list" && `${value ?? ""}`.trim() === "") {
      errors[path] = `${field.label} is required.`;
      return;
    }
  }

  if (
    field.kind === "url" &&
    typeof value === "string" &&
    value.trim() &&
    !isValidUserEnteredUrl(value)
  ) {
    errors[path] = `Enter a valid ${field.label.toLowerCase()}.`;
  }

  if (
    field.kind === "number" &&
    value !== undefined &&
    value !== null &&
    (typeof value !== "number" ||
      Number.isNaN(value) ||
      (field.min !== undefined && value < field.min))
  ) {
    errors[path] = `${field.label} must be ${field.min ?? 0} or more.`;
  }
}

export function validateBusinessForm(values: BusinessFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  if (values.businessType === "mall_store" && !values.storeNumber.trim()) {
    errors.store_number = "Store number is required for mall stores.";
  }

  if (values.mapDirections.trim() && !mapPinHref(values.mapDirections))
    errors.map_directions = MAP_PIN_ERROR;

  if (values.businessType) {
    const details = coerceBusinessDetails(values.businessType, values.businessDetails);
    for (const field of BUSINESS_DETAILS_SECTIONS[values.businessType].fields) {
      validateDetailsField(
        field,
        (details as unknown as Record<string, unknown>)[field.name],
        errors
      );
    }
  }

  if (values.phone && !businessNumber(values.phone.trim())) {
    errors.phone = "Enter a valid South African number.";
  }

  const whatsapp = values.whatsapp ? businessNumber(values.whatsapp.trim()) : undefined;
  if (whatsapp === null) errors.whatsapp = "Enter a valid South African WhatsApp number.";
  else if (whatsapp && whatsapp.kind !== "mobile") errors.whatsapp = WHATSAPP_NEEDS_MOBILE;

  if (values.website && !isValidUserEnteredUrl(values.website)) {
    errors.website = "Enter a valid website URL.";
  }

  const socialFields: Array<[keyof BusinessFormValues, string]> = [
    ["socialFacebook", "Enter a valid Facebook URL."],
    ["socialInstagram", "Enter a valid Instagram URL."],
    ["socialTwitter", "Enter a valid X / Twitter URL."],
    ["socialTiktok", "Enter a valid TikTok URL."],
    ["socialYoutube", "Enter a valid YouTube URL."],
  ];

  for (const [field, message] of socialFields) {
    const rawValue = values[field];
    if (typeof rawValue === "string" && rawValue.trim() && !isValidUserEnteredUrl(rawValue)) {
      errors[field] = message;
    }
  }

  return errors;
}

/* ── Payment methods ───────────────────────────────────── */

export const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((value) => ({
  value,
  label: PAYMENT_METHOD_LABELS[value],
}));

/* ── Visit facts (business_details) ────────────────────── */

export const VISITOR_FEATURE_OPTIONS = VISITOR_FEATURES.map((value) => ({
  value,
  label: VISITOR_FEATURE_LABELS[value],
}));

/**
 * business_details to submit: the given details (or just the type) with the
 * visit facts set, or undefined when there is nothing to store.
 */
export function withVisitDetails(
  details: Record<string, unknown> | null | undefined,
  type: string,
  visit: VisitDetails
): Record<string, unknown> | undefined {
  const {
    walk_in_policy: _policy,
    visitor_features: _features,
    ...rest
  } = details && details.type === type ? details : { type };
  const out: Record<string, unknown> = { ...rest, type };
  if (visit.walkInPolicy) out.walk_in_policy = visit.walkInPolicy;
  if (visit.visitorFeatures.length > 0) out.visitor_features = visit.visitorFeatures;
  return Object.keys(out).length > 1 ? out : undefined;
}

/* ── Opening hours (operating_hours) ───────────────────── */

export interface DayHours {
  open: string;
  close: string;
  closed: boolean;
}

export interface BusinessHours {
  monFri: DayHours;
  sat: DayHours;
  sun: DayHours;
  publicHolidays: DayHours;
  open24: boolean;
  byAppointment: boolean;
}

const EMPTY_DAY: DayHours = { open: "", close: "", closed: false };

/** Nothing is set (or saved) until the poster sets hours; Sunday is not assumed closed. */
export const EMPTY_BUSINESS_HOURS: BusinessHours = {
  monFri: EMPTY_DAY,
  sat: EMPTY_DAY,
  sun: EMPTY_DAY,
  publicHolidays: EMPTY_DAY,
  open24: false,
  byAppointment: false,
};

/** "08:00 - 17:00", "Closed", or "" while a time is missing. */
function dayHoursText(day: DayHours): string {
  if (day.closed) return "Closed";
  return day.open && day.close ? `${day.open} - ${day.close}` : "";
}

const pad = (time: string) => (time.length === 4 ? `0${time}` : time);

/** Reads one stored line ("08:00 - 17:00", "8:00-17:30", "Closed"); anything else is empty. */
export function parseDayHours(raw: unknown): DayHours {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (/^closed$/i.test(text)) return { open: "", close: "", closed: true };
  const match = text.match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
  return match ? { open: pad(match[1]), close: pad(match[2]), closed: false } : EMPTY_DAY;
}

/** Form state from stored operating_hours (older "By appointment" lines become the flag). */
export function readBusinessHours(raw: unknown): BusinessHours {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const appointmentLine = BUSINESS_HOURS_GROUPS.some(
    ({ stored }) =>
      typeof record[stored] === "string" &&
      /^(by appointment|appointment.only)$/i.test((record[stored] as string).trim())
  );
  return {
    monFri: parseDayHours(record.Mon_Fri),
    sat: parseDayHours(record.Sat),
    sun: parseDayHours(record.Sun),
    publicHolidays: parseDayHours(record.Public_holidays),
    open24: record.Open_24_hours === true,
    byAppointment: record.By_appointment === true || appointmentLine,
  };
}

/** operating_hours to submit; open 24 hours replaces the day lines. */
export function businessHoursPayload(hours: BusinessHours): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  if (hours.open24) out.Open_24_hours = true;
  else
    for (const { key, stored } of BUSINESS_HOURS_GROUPS) {
      const text = dayHoursText(hours[key]);
      if (text) out[stored] = text;
    }
  if (hours.byAppointment) out.By_appointment = true;
  return out;
}

export function hoursProblem(days: { open: string; close: string; closed?: boolean }[]) {
  if (
    days.some(
      (day) => !day.closed && day.open !== "appointment" && Boolean(day.open) !== Boolean(day.close)
    )
  )
    return "Enter both opening and closing times or clear both.";
  if (days.some((day) => !day.closed && day.open && day.open === day.close))
    return "Choose different opening and closing times.";
}
export function businessHoursProblem(hours: BusinessHours) {
  return hours.open24
    ? undefined
    : hoursProblem(BUSINESS_HOURS_GROUPS.map(({ key }) => hours[key]));
}
