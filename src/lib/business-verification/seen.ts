/**
 * Viewed by VerifyMzansi (spec §4). A verifier schedules a live video call or a
 * visit, reports what they saw, and a different
 * staff member approves. Visited addresses and photos are never public.
 */

import { isSaPublicHoliday } from "./sa-public-holidays";

export const MIN_SEEN_PHOTOS = 3;

export const PREMISES_TYPES = [
  "shop",
  "home_based",
  "market_stall",
  "mobile_service",
  "online_with_stock",
  "office",
] as const;

export type SeenPhoto = {
  fileId: string;
  takenAt: string;
  lat: number | null;
  lng: number | null;
  by: string;
};

export type SeenReport = {
  outcome: "seen" | "not_confirmed";
  identityConfirmed: boolean;
  signage: boolean;
  productsSeen: string;
  premisesType: (typeof PREMISES_TYPES)[number] | null;
  notes: string | null;
  /** Visits: the town or city seen; falls back to the profile's city. */
  city?: string | null;
  by: string;
  at: string;
};

export type SeenState = {
  method: "video" | "visit";
  postKind?: "business" | "listing";
  unavailable?: string[];
  lines?: string[];
  callerPhone?: string | null;
  callPhone?: string | null;
  address?: string | null;
  slots?: string[];
  consentScreenshots?: boolean;
  assignedTo?: string | null;
  proposedFor?: string | null;
  scheduledFor?: string | null;
  photos?: SeenPhoto[];
  report?: SeenReport | null;
};

/** What an approval of a Seen case still needs. */
export function seenApprovalGaps(seen: SeenState | null, approverId: string): string[] {
  const gaps: string[] = [];
  if (!seen?.report) {
    gaps.push("The verifier hasn't submitted a report yet.");
    return gaps;
  }
  if (seen.report.by === approverId) {
    gaps.push("A different staff member must approve the report you wrote.");
  }
  if (seen.report.outcome !== "seen") gaps.push("The verifier could not confirm the business.");
  if (!seen.report.identityConfirmed)
    gaps.push(
      seen.method === "video"
        ? "The caller could not be matched to the account selfie."
        : "The person seen didn't show an ID matching the owner's verified name."
    );
  if (seen.method === "visit" && (seen.photos?.length ?? 0) < MIN_SEEN_PHOTOS) {
    gaps.push(`Add at least ${MIN_SEEN_PHOTOS} photos or screenshots.`);
  }
  return gaps;
}

export type VisitArea = {
  city: string | null;
  address: string | null;
  available: boolean;
  alert: boolean;
  videoUnavailable?: string[];
  unavailable?: string[];
};
export const BOOKING_DAYS = 30;
export const hourOptions = Array.from({ length: 7 }, (_, index) => index + 10);
export const hourLabel = (hour: number) =>
  String(hour).padStart(2, "0") + ":00 – " + String(hour + 1).padStart(2, "0") + ":00";
/**
 * Whether a viewing can be booked at this hour: on the hour, from 10:00 to
 * 17:00 South African time, within the next 30 days, Monday to Saturday, and
 * never on a South African public holiday (nobody is on duty then). The owner's
 * booking request and staff scheduling are both checked with this on the
 * server, so a day the calendar does not offer is refused there too.
 */
export function isBookable(value: string, now = Date.now()) {
  const t = Date.parse(value);
  if (!Number.isFinite(t) || t <= now || t > now + BOOKING_DAYS * 86400000 || t % 3600000 !== 0)
    return false;
  const instant = new Date(t);
  if (instant.toISOString() !== value || !hourOptions.includes(instant.getUTCHours() + 2))
    return false;
  // South Africa is UTC+2 all year (no daylight saving).
  const saDay = new Date(t + 2 * 3600000);
  return saDay.getUTCDay() !== 0 && !isSaPublicHoliday(saDay.toISOString().slice(0, 10));
}
export function formatAppointment(value: string) {
  const t = new Date(value);
  if (!Number.isFinite(t.getTime())) return value;
  return (
    t.toLocaleDateString("en-ZA", {
      timeZone: "Africa/Johannesburg",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }) +
    " · " +
    (t.getUTCMinutes() === 0 && hourOptions.includes(t.getUTCHours() + 2)
      ? hourLabel(t.getUTCHours() + 2)
      : t.toLocaleTimeString("en-GB", {
          timeZone: "Africa/Johannesburg",
          hour: "2-digit",
          minute: "2-digit",
        })) +
    " SAST"
  );
}

/** Show the local spelling of a dedicated South African call line. */
export function viewingPhone(phone: string) {
  return phone.replace(/^[+]27([0-9]{2})([0-9]{3})([0-9]{4})$/, "0$1 $2 $3");
}
