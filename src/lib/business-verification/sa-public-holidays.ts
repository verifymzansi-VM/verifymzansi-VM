/**
 * South African public holidays (Public Holidays Act 36 of 1994): the fixed
 * days, Good Friday and Family Day (from Easter), and the Monday off when a
 * holiday falls on a Sunday. One-off days the President declares (such as
 * election days) are not known in advance and are not listed.
 */

const FIXED: ReadonlyArray<[month: number, day: number]> = [
  [1, 1], // New Year's Day
  [3, 21], // Human Rights Day
  [4, 27], // Freedom Day
  [5, 1], // Workers' Day
  [6, 16], // Youth Day
  [8, 9], // National Women's Day
  [9, 24], // Heritage Day
  [12, 16], // Day of Reconciliation
  [12, 25], // Christmas Day
  [12, 26], // Day of Goodwill
];

const iso = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);

/** Easter Sunday (Gregorian, anonymous algorithm) as [month, day]. */
function easter(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

const cache = new Map<number, Set<string>>();

/** Every public holiday of a year, as "YYYY-MM-DD" South African dates. */
export function saPublicHolidays(year: number): Set<string> {
  const known = cache.get(year);
  if (known) return known;
  const days = new Set<string>();
  for (const [month, day] of FIXED) {
    days.add(iso(year, month, day));
    // A holiday on a Sunday: the Monday after is a public holiday.
    if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0)
      days.add(iso(year, month, day + 1));
  }
  const [month, day] = easter(year);
  days.add(iso(year, month, day - 2)); // Good Friday
  days.add(iso(year, month, day + 1)); // Family Day
  cache.set(year, days);
  return days;
}

/** Whether a South African date ("YYYY-MM-DD") is a public holiday. */
export function isSaPublicHoliday(date: string): boolean {
  return saPublicHolidays(Number(date.slice(0, 4))).has(date);
}
