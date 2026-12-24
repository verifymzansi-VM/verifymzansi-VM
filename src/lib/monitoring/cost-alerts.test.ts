/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    values,
    store: {
      get: vi.fn(async (name: string) => values.get(name) ?? null),
      put: vi.fn(async (name: string, value: string) => {
        values.set(name, value);
      }),
    } as {
      get: (name: string) => Promise<string | null>;
      put: (name: string, value: string) => Promise<void>;
    } | null,
    send: vi.fn(async () => ({ success: true, messageId: "m1" })),
    captureMessage: vi.fn(),
  };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/free-plan-limits", () => ({
  counterStore: async () => mocks.store,
  EMAILS_DAILY_ALERT_AT: 80,
  IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS: 5000,
  IMAGES_MONTHLY_BUDGET: 25_000,
  PHOTOS_BUDGET_ALERT_AT: 20_000,
  PHOTOS_MONTHLY_ALERT_AT: 4000,
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: mocks.captureMessage }));

import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import {
  noteEmailsSentToday,
  notePhotoTransformations,
  noteSignInEmailLimit,
  resetCostAlertsForTests,
} from "./cost-alerts";

const day = new Date("2026-12-05T10:00:00Z");

beforeEach(() => {
  resetCostAlertsForTests();
  mocks.values.clear();
  mocks.send.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("Free-plan cost alerts", () => {
  it("stays quiet below 80 emails a day and reads nothing", async () => {
    expect(await noteEmailsSentToday(79, day, mocks.send)).toBe(false);
    expect(await noteEmailsSentToday(Number.NaN, day, mocks.send)).toBe(false);
    expect(mocks.store!.get).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("emails the support address once a day when Auth's hourly email limit is reached", async () => {
    expect(await noteSignInEmailLimit(day, mocks.send)).toBe(true);
    expect(await noteSignInEmailLimit(day, mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [SUPPORT_CONTACT_EMAIL],
        idempotencyKey: "cost-alert/sign-in-emails/2026-12-05",
      })
    );
    expect(await noteSignInEmailLimit(new Date("2026-12-06T10:00:00Z"), mocks.send)).toBe(true);
  });

  it("emails the support address once at 80 emails, and not again that day", async () => {
    expect(await noteEmailsSentToday(80, day, mocks.send)).toBe(true);
    expect(await noteEmailsSentToday(81, day, mocks.send)).toBe(false);
    expect(await noteEmailsSentToday(95, new Date("2026-12-05T23:00:00Z"), mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [SUPPORT_CONTACT_EMAIL],
        idempotencyKey: "cost-alert/emails/2026-12-05",
        subject: "VerifyMzansi: 80 of 100 free emails sent today",
      })
    );
    // A new day raises a new alert.
    expect(await noteEmailsSentToday(80, new Date("2026-12-06T00:05:00Z"), mocks.send)).toBe(true);
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it("does not repeat an alert another server copy already raised", async () => {
    mocks.values.set("cost-alert/emails/2026-12-05", "2026-12-05T09:00:00.000Z");
    expect(await noteEmailsSentToday(85, day, mocks.send)).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("emails once at 4,000 photo transformations a month, and not again that month", async () => {
    expect(await notePhotoTransformations(3999, day, mocks.send)).toBe(false);
    expect(await notePhotoTransformations(4000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(4600, new Date("2026-12-28T12:00:00Z"), mocks.send)).toBe(
      false
    );
    resetCostAlertsForTests(); // a fresh server copy still finds the shared memory
    expect(await notePhotoTransformations(5000, new Date("2026-12-30T12:00:00Z"), mocks.send)).toBe(
      false
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "cost-alert/photos/2026-12" })
    );
    expect(await notePhotoTransformations(4000, new Date("2027-01-02T00:00:00Z"), mocks.send)).toBe(
      true
    );
  });

  it("emails once more at 80% of the monthly photo budget", async () => {
    expect(await notePhotoTransformations(4000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(19_999, day, mocks.send)).toBe(false);
    expect(await notePhotoTransformations(20_000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(30_000, day, mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ idempotencyKey: "cost-alert/photos-budget/2026-12" })
    );
  });

  it("still alerts once per copy without the shared memory, and never throws", async () => {
    const store = mocks.store;
    mocks.store = null;
    try {
      mocks.send.mockRejectedValueOnce(new Error("provider down"));
      await expect(noteEmailsSentToday(90, day, mocks.send)).resolves.toBe(true);
      expect(await noteEmailsSentToday(91, day, mocks.send)).toBe(false);
    } finally {
      mocks.store = store;
    }
  });
});
