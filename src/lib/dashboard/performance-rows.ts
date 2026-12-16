/**
 * The Performance page's per-post list and wording (src/app/dashboard/metrics).
 *
 * The database read returned at most 10 posts with any activity before
 * 20261216180000_dashboard_reads_and_booking_days.sql; after it, every live post.
 * Live posts the read leaves out are added with no activity, but only when
 * the read was not cut short, so a missing post never shows false zeros.
 */

/** The most posts the older database read returned. */
const OLD_TOP_POSTS_LIMIT = 10;

export type PerPostRow = {
  key: string;
  title: string;
  area: string;
  appearances: number;
  opens: number;
  views: number;
  contacts: number;
  saves: number;
  shares: number;
};

export function perPostRows(
  fromRead: PerPostRow[],
  livePosts: { id: string; title: string; area: string }[]
): { rows: PerPostRow[]; cutShort: boolean } {
  const seen = new Set(fromRead.map((row) => row.key));
  const missing = livePosts.filter((post) => !seen.has(post.id));
  const cutShort = missing.length > 0 && fromRead.length >= OLD_TOP_POSTS_LIMIT;
  if (cutShort) return { rows: fromRead, cutShort };
  return {
    rows: [
      ...fromRead,
      ...missing.map((post) => ({
        key: post.id,
        title: post.title,
        area: post.area,
        appearances: 0,
        opens: 0,
        views: 0,
        contacts: 0,
        saves: 0,
        shares: 0,
      })),
    ],
    cutShort: false,
  };
}

/** "1 time", "3 times". */
export function timesLabel(count: number): string {
  return count === 1 ? "time" : "times";
}

/** One decimal with a point, as the enquiry rate shows it: 6.1. */
export function oneDecimal(value: number): string {
  return value.toFixed(1);
}
