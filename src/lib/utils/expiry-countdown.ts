const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A post is close to its end, and worth a warning colour, from this many days before it. */
const EXPIRING_SOON_DAYS = 14;

const inWords = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;

/** Whether the end date has passed or is at most 14 days away. */
export function isExpiringSoon(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const expiryMs = new Date(expiresAt).getTime();
  return Number.isFinite(expiryMs) && expiryMs - nowMs <= EXPIRING_SOON_DAYS * DAY_MS;
}

/** "Expires in 150 days", "Expires in 2 hours" (under 48 hours) or "Expired". */
export function getExpiryCountdownLabel(
  expiresAt: string | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!expiresAt) return null;

  const expiryMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(expiryMs)) return null;

  const diffMs = expiryMs - nowMs;
  if (diffMs <= 0) return "Expired";

  if (diffMs < HOUR_MS) {
    const minutes = Math.max(1, Math.ceil(diffMs / MINUTE_MS));
    return `Expires in ${inWords(minutes, "minute")}`;
  }

  if (diffMs < 48 * HOUR_MS) {
    const hours = Math.max(1, Math.ceil(diffMs / HOUR_MS));
    return `Expires in ${inWords(hours, "hour")}`;
  }

  const days = Math.max(1, Math.ceil(diffMs / DAY_MS));
  return `Expires in ${inWords(days, "day")}`;
}
