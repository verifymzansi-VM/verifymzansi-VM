/**
 * What a business check notice says, in the bell and in its email
 * (20261211133000_clearer_notices_and_emails.sql records which badge and what
 * happened). A notice made before that update has neither and keeps the
 * general wording.
 */
export type BusinessCheckKind = "cipc" | "cipc_link" | "seen";
export type BusinessCheckOutcome =
  "approved" | "not_approved" | "removed" | "message" | "visit_booked" | "visit_cancelled";

export interface BusinessCheckNoticeInput {
  kind?: BusinessCheckKind | null;
  outcome?: BusinessCheckOutcome | null;
  /** The booked visit or call (visit_booked only). */
  visitAt?: string | null;
  callerPhone?: string | null;
  /** The business's name as posted, if known. */
  businessName?: string | null;
}

export interface BusinessCheckNotice {
  title: string;
  message: string;
  tone: "success" | "warning" | "info";
}

/** The badge a check earns, as members see it. */
export function businessCheckBadge(kind: BusinessCheckKind): string {
  return kind === "seen" ? "Viewed by VerifyMzansi" : "CIPC registered";
}

/** A time in South African time, e.g. "Fri 18 Dec 2026, 10:00". */
export function formatSouthAfricanTime(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleString("en-ZA", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Johannesburg",
  });
}

const BUSINESS_CHECK_FALLBACK: BusinessCheckNotice = {
  title: "Business verification update",
  message: "Open verification to see the details.",
  tone: "info",
};

export function businessCheckNotice(input: BusinessCheckNoticeInput): BusinessCheckNotice {
  const { kind, outcome } = input;
  if (!kind || !outcome) return BUSINESS_CHECK_FALLBACK;
  const badge = businessCheckBadge(kind);
  const name = input.businessName?.trim();
  const business = name ? `“${name}”` : "your business";
  const Business = name ? `“${name}”` : "Your business";
  switch (outcome) {
    case "approved":
      return {
        title: `${badge} badge approved`,
        message:
          kind === "cipc_link"
            ? `${Business} is now linked to your main company profile and shows the ${badge} badge.`
            : `${Business} now shows the ${badge} badge.`,
        tone: "success",
      };
    case "not_approved":
      return {
        title: `${badge} check not approved`,
        message: `The ${badge} check for ${business} was not approved. Open verification to see why and what you can do next.`,
        tone: "warning",
      };
    case "removed":
      return {
        title: `${badge} badge removed`,
        message: `${Business} no longer shows the ${badge} badge. Open verification to see why.`,
        tone: "warning",
      };
    case "message":
      return {
        title: `Message about your ${badge} check`,
        message: `Our team sent you a message about ${business}. Open verification to read it and reply.`,
        tone: "info",
      };
    case "visit_booked": {
      const number = kind === "seen" && input.callerPhone;
      const safety = number
        ? " Expect a WhatsApp video call from " +
          number +
          ". Check this number in your booking. Decline other numbers. Never share a code, ID or payment."
        : "";
      const when = input.visitAt ? formatSouthAfricanTime(input.visitAt) : null;
      return {
        title: `${badge} check booked`,
        message: when
          ? `Your ${badge} check for ${business} is booked for ${when} (South African time).` +
            safety
          : `Your ${badge} check for ${business} is booked. Open verification to see when.` +
            safety,
        tone: "info",
      };
    }
    case "visit_cancelled":
      return {
        title: `${badge} booking changed`,
        message: `The booked ${badge} check for ${business} was cancelled. Open verification to see what happens next.`,
        tone: "warning",
      };
  }
}
