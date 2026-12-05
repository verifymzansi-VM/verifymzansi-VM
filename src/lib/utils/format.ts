import { sanitizeSaPhoneInput } from "@/lib/utils/phone";

/**
 * Group a Rand amount with a non-breaking space ("12 999.50").
 *
 * Deliberately avoids `toLocaleString("en-ZA")`: Node and browsers ship
 * different ICU data for en-ZA (", " vs " " grouping, "." vs "," decimals),
 * which made server-rendered prices mismatch on hydration.
 */
export function formatRandAmount(rand: number, fractionDigits: 0 | 2 = 0): string {
  const safe = Number.isFinite(rand) ? rand : 0;
  const [whole, fraction] = Math.abs(safe).toFixed(fractionDigits).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return `${safe < 0 ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Format an amount in cents as South African Rand.
 * @example formatZAR(26000) → "R 260.00"
 */
export function formatZAR(cents: number): string {
  if (Number.isNaN(cents) || !Number.isFinite(cents)) return "R 0.00";
  return `R ${formatRandAmount(cents / 100, 2)}`;
}

/**
 * Format a short ZAR display (no decimals for round amounts).
 * @example formatZARShort(26000) → "R260"
 */
export function formatZARShort(cents: number): string {
  if (Number.isNaN(cents) || !Number.isFinite(cents)) return "R0";
  const rand = cents / 100;
  return `R${formatRandAmount(rand, rand % 1 === 0 ? 0 : 2)}`;
}

const SA_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SA_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
/** South Africa Standard Time is UTC+2 all year (no daylight saving). */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/**
 * Deterministic short event date in South African time, e.g. "Sat 15 Mar".
 * Identical on the server and in every browser, so safe in client components.
 */
export function formatSaShortDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "";
  const sast = new Date(d.getTime() + SAST_OFFSET_MS);
  return `${SA_WEEKDAYS[sast.getUTCDay()]} ${sast.getUTCDate()} ${SA_MONTHS[sast.getUTCMonth()]}`;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Whole South African calendar days from `from` to `to`: 0 when both fall on the
 * same SAST day, 1 when `to` is the next SAST day, negative when `to` is earlier.
 * Returns NaN for an invalid date. Deterministic (no locale or time-zone APIs).
 */
export function saCalendarDaysBetween(from: Date | string, to: Date | string): number {
  const fromMs = (typeof from === "string" ? new Date(from) : from).getTime();
  const toMs = (typeof to === "string" ? new Date(to) : to).getTime();
  const saDay = (ms: number) => Math.floor((ms + SAST_OFFSET_MS) / MS_PER_DAY);
  return saDay(toMs) - saDay(fromMs);
}

const SA_MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * Deterministic long date in South African time, e.g. "26 September 2026".
 * Safe in client components (no locale or time-zone drift on hydration).
 */
export function formatSaLongDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "";
  const sast = new Date(d.getTime() + SAST_OFFSET_MS);
  return `${sast.getUTCDate()} ${SA_MONTHS_LONG[sast.getUTCMonth()]} ${sast.getUTCFullYear()}`;
}

/**
 * Format a date for display.
 * @example formatDate(new Date()) → "19 Feb 2026"
 */
export function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    // South African time on every server and browser.
    timeZone: "Africa/Johannesburg",
  });
}

/**
 * Format a date with time.
 * @example formatDateTime(new Date()) → "19 Feb 2026, 14:30"
 */
export function formatDateTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Johannesburg",
  });
}

/**
 * Format a relative time string.
 * @example formatRelativeTime(new Date(Date.now() - 3600000)) → "1 hour ago"
 */
export function formatRelativeTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const now = Date.now();
  const diffMs = now - d.getTime();

  // Handle future dates gracefully
  if (diffMs < 0) return "just now";

  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);

  if (diffSec < 60) return "just now";
  if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
  if (diffWeeks < 5) return `${diffWeeks} week${diffWeeks === 1 ? "" : "s"} ago`;
  if (diffMonths < 12) return `${diffMonths} month${diffMonths === 1 ? "" : "s"} ago`;

  return formatDate(d);
}

/**
 * Format a South African phone number.
 * @example formatPhone("+27821234567") → "+27 82 123 4567"
 */
export function formatPhone(phone: string): string {
  const cleaned = sanitizeSaPhoneInput(phone).replace(/\D/g, "");
  if (cleaned.startsWith("27") && cleaned.length === 11) {
    return `+27 ${cleaned.slice(2, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  if (cleaned.startsWith("0") && cleaned.length === 10) {
    return `0${cleaned.slice(1, 3)} ${cleaned.slice(3, 6)} ${cleaned.slice(6)}`;
  }
  return phone;
}

/**
 * A person on the staff screens (Staff roles, Restrictions): the short name
 * with the start of the account number, so two people with the same short
 * name can be told apart; the start of the account number alone without one.
 * @example formatStaffPerson("Thando D.", "1a2b3c4d-…") → "Thando D. · 1a2b3c4d…"
 */
export function formatStaffPerson(name: string | null | undefined, accountId: string): string {
  const reference = `${accountId.slice(0, 8)}…`;
  return name ? `${name} · ${reference}` : reference;
}

/** "999", "1.4K", "12K", "1.2M": short counts for icons (likes, views). */
export function formatCompactCount(value: number): string {
  const safe = Math.max(0, Math.floor(value));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (safe >= 10_000) return `${Math.round(safe / 1000)}K`;
  if (safe >= 1000) return `${(safe / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(safe);
}
