/** @vitest-environment node */
import { expect, it } from "vitest";
import {
  postingAllowanceSchema,
  restoredPostingPlanInfo,
  restoredPostingPlans,
} from "./posting-allowance";
const id = "11111111-1111-4111-8111-111111111111";
const facts = () =>
  postingAllowanceSchema.parse({
    account_id: id,
    profile_exists: true,
    capacity: 0,
    used: 0,
    creation_remaining: 0,
    max_photos: 10,
    max_videos: 1,
    tier: "free",
    trial_ends_at: null,
    trial_used: false,
    package_running: false,
    trial_offer: {
      eligible: true,
      sevenDayAvailable: true,
      thirtyDayAvailable: true,
      remaining: null,
      launchEnabled: true,
      shortDays: 7,
      longDays: 30,
    },
  });
it("offers a new trial without inventing scarcity or bypass authority", () => {
  const view = restoredPostingPlanInfo(facts());
  expect(view).toMatchObject({
    tier: "free",
    isTrial: true,
    freePostAvailable: true,
    maxAllowed: 1,
    postingLimitBypassEnabled: false,
  });
});
it("uses an existing shared or trial allowance without offering another grant", () => {
  const view = restoredPostingPlanInfo({
    ...facts(),
    capacity: 4,
    used: 3,
    creation_remaining: 1,
    tier: "active",
    max_photos: 8,
    max_videos: 0,
    trial_used: true,
  });
  expect(view).toMatchObject({
    tier: "active",
    freePostAvailable: false,
    isTrial: false,
    maxAllowed: 4,
    currentCount: 3,
    creationRemaining: 1,
    maxPhotos: 8,
    videoAllowed: false,
  });
});
it("keeps real slot counts while a released activation still uses the period allowance", () => {
  expect(
    restoredPostingPlanInfo({
      ...facts(),
      capacity: 1,
      used: 0,
      creation_remaining: 0,
      tier: "active",
      trial_used: true,
    })
  ).toMatchObject({ maxAllowed: 1, currentCount: 0, creationRemaining: 0 });
});
it("keeps an expired and consumed trial closed", () => {
  const base = facts();
  expect(
    restoredPostingPlanInfo({
      ...base,
      trial_used: true,
      trial_offer: {
        ...base.trial_offer,
        eligible: false,
        sevenDayAvailable: false,
        thirtyDayAvailable: false,
      },
      max_photos: 0,
      max_videos: 0,
    })
  ).toMatchObject({ freePostAvailable: false, maxAllowed: 0, maxPhotos: 0, videoAllowed: false });
});
it("shows only unambiguous native retail prices and features", () => {
  const plan = {
    id,
    code: "market_month",
    label: "Current price",
    area: "market" as const,
    price_cents: "7300",
    currency: "ZAR" as const,
    duration_days: 30,
    slot_capacity: 1,
    max_photos: 6,
    max_videos: 0,
    addon_capabilities: ["urgent" as const],
  };
  const offers = restoredPostingPlans({ plans: [plan], addons: [] }, "MZANSI_MARKET");
  expect(offers).toHaveLength(1);
  expect(offers[0]).toMatchObject({
    priceCents: 7300,
    features: { maxPhotos: 6, videoAllowed: false },
  });
  expect(
    restoredPostingPlans(
      { plans: [plan, { ...plan, id: "22222222-2222-4222-8222-222222222222" }], addons: [] },
      "MZANSI_MARKET"
    )
  ).toEqual([]);
  expect(restoredPostingPlans({ plans: [plan], addons: [] }, "MZANSI_BUSINESS")).toEqual([]);
});
it("requires package_running now that 20261126202833 is applied (finding 221)", () => {
  expect(postingAllowanceSchema.parse({ ...facts(), package_running: true }).package_running).toBe(
    true
  );
  const { package_running: _dropped, ...withoutKey } = facts();
  expect(() => postingAllowanceSchema.parse(withoutKey)).toThrow();
  expect(() => postingAllowanceSchema.parse({ ...facts(), package_running: "yes" })).toThrow();
});
