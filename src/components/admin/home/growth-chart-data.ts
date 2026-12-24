import { formatRandAmount } from "@/lib/utils/format";

/** One figure per South African day; the last one is today so far. */
export type GrowthSeries = {
  key: string;
  title: string;
  /** What the figure counts and where it comes from, in a sentence. */
  meaning: string;
  unit: "count" | "cents";
  firstDay: string;
  /** The first day a record exists; days before it have no history. */
  since: string | null;
  daily: number[];
  /** Days whose figure is an estimate. */
  estimated?: boolean[];
};
export type GrowthPoint = { day: string; value: number | null; estimated: boolean };

export const GROWTH_RANGES = [7, 28, 90] as const;
export type GrowthRange = (typeof GROWTH_RANGES)[number];

const DAY_MS = 86_400_000;
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** "24 Dec" for "2026-12-24". */
export function shortDay(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month - 1]}`;
}

export function formatFigure(value: number, unit: GrowthSeries["unit"]): string {
  if (unit === "cents") return `R${formatRandAmount(value / 100, value % 100 === 0 ? 0 : 2)}`;
  return new Intl.NumberFormat("en-ZA", { maximumFractionDigits: 0 }).format(value);
}

/** The last `range` days; null on a day before the first record. */
export function pointsOf(series: GrowthSeries, range: GrowthRange): GrowthPoint[] {
  const start = Date.parse(`${series.firstDay}T00:00:00Z`);
  return series.daily
    .map((value, i) => {
      const day = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
      return {
        day,
        value: series.since !== null && day >= series.since ? value : null,
        estimated: series.estimated?.[i] ?? false,
      };
    })
    .slice(-range);
}

/** A clean top for the axis: 1, 2 or 5 times a power of ten, and at least `least`. */
export function axisTop(highest: number, least: number): number {
  if (highest <= least) return least;
  const power = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 5, 10].map((step) => step * power).find((top) => top >= highest)!;
}
