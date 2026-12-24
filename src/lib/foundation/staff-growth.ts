import "server-only";

import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { settleStaffCommand } from "./staff-command";

/**
 * The admin Home's growth figures
 * (20261224050000_admin_home_growth_figures.sql): totals, the last 90 South
 * African days and the most popular public posts. The database answers admins
 * only, and names no person. `since` is the first day a record exists: a day
 * before it has no history, which is not the same as zero.
 */
export const GROWTH_DAYS = 90;

const count = z.number().int().nonnegative();
const daily = z.array(count).length(GROWTH_DAYS);
const since = z.iso.date().nullable();
const popularPosts = z
  .array(
    z.strictObject({
      id: z.uuid(),
      area: z.enum(["market", "business", "tourism_events"]),
      title: z.string().min(1),
      count: z.number().int().positive(),
    })
  )
  .max(5);

const staffGrowthSchema = z.strictObject({
  version: z.literal(1),
  generated_at: z.iso.datetime({ offset: true }),
  first_day: z.iso.date(),
  today: z.iso.date(),
  accounts: z.strictObject({ total: count, unconfirmed: count, since, daily }),
  identity: z.strictObject({
    not_started: count,
    in_progress: count,
    stopped: count,
    with_staff: count,
    declined: count,
    verified: count,
  }),
  posts: z.strictObject({
    market: count,
    business: count,
    tourism_events: count,
    most_viewed: popularPosts,
    most_liked: popularPosts,
  }),
  views: z.strictObject({ total: count, since, daily }),
  likes: z.strictObject({ total: count, since, daily }),
  sales: z.strictObject({ total_cents: count, payments: count, since, daily_cents: daily }),
});
export type StaffGrowth = z.infer<typeof staffGrowthSchema>;

export async function readStaffGrowth(api: FoundationAuthenticatedApi): Promise<StaffGrowth> {
  return settleStaffCommand(
    api.rpc("get_staff_growth_overview", {}, { get: false }),
    staffGrowthSchema
  );
}

const AREA_PATHS = {
  market: "listing",
  business: "mzansi-business",
  tourism_events: "tourism-events",
} as const;

/** The public page of a popular post. */
export const growthPostHref = (post: { id: string; area: keyof typeof AREA_PATHS }) =>
  `/${AREA_PATHS[post.area]}/${post.id}`;
