import { isSaPublicHoliday } from "../../src/lib/business-verification/sa-public-holidays.ts";

/**
 * 10:00 South African time (08:00 UTC) on the first day after today that a
 * business check can be booked: Monday to Saturday, not a public holiday
 * (update 20261216180000_dashboard_reads_and_booking_days refuses the rest).
 */
export function nextBookableHour() {
  for (let ahead = 1; ; ahead += 1) {
    const day = new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
    if (new Date(`${day}T08:00:00.000Z`).getUTCDay() !== 0 && !isSaPublicHoliday(day))
      return `${day}T08:00:00.000Z`;
  }
}
