import type { StaffGrowth } from "@/lib/foundation/staff-growth";

const days = (values: Record<number, number>) =>
  Object.assign(Array<number>(90).fill(0), values) as number[];

/** Growth figures as the database answers them: 26 September to 24 December 2026. */
export const growthFixture = (): StaffGrowth => ({
  version: 1,
  generated_at: "2026-12-24T03:00:00+00:00",
  first_day: "2026-09-26",
  today: "2026-12-24",
  accounts: { total: 1240, unconfirmed: 31, since: "2026-02-01", daily: days({ 89: 3, 60: 12 }) },
  identity: {
    not_started: 700,
    in_progress: 4,
    stopped: 86,
    with_staff: 7,
    declined: 13,
    verified: 430,
  },
  posts: {
    market: 20,
    business: 11,
    tourism_events: 5,
    most_viewed: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        area: "market",
        title: "Oak table",
        count: 44,
      },
    ],
    most_liked: [],
  },
  // Counting began on 14 December.
  views: { total: 512, since: "2026-12-14", daily: days({ 79: 100, 89: 12 }) },
  likes: { total: 18, since: "2026-12-14", daily: days({ 85: 2 }) },
  sales: {
    total_cents: 5_830_050,
    payments: 9,
    since: "2026-11-20",
    daily_cents: days({ 88: 690_000 }),
  },
});
