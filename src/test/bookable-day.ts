import { isSaPublicHoliday } from "../lib/business-verification/sa-public-holidays";

/**
 * The first South African date after today on which a business check can be
 * booked (Monday to Saturday, not a public holiday), as "YYYY-MM-DD". Tests
 * that book "tomorrow" use it, so they still pass on a Saturday or the day
 * before a holiday.
 */
export function nextBookableDay(now = Date.now()): string {
  for (let ahead = 1; ; ahead += 1) {
    // 10:00 South African time is 08:00 UTC on the same date.
    const day = new Date(now + ahead * 86_400_000).toISOString().slice(0, 10);
    const weekday = new Date(day + "T08:00:00.000Z").getUTCDay();
    if (weekday !== 0 && !isSaPublicHoliday(day)) return day;
  }
}
