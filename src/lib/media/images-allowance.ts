import "server-only";

import {
  counterStore,
  IMAGES_MONTHLY_BUDGET,
  PHOTOS_MONTHLY_ALERT_AT,
} from "../monitoring/free-plan-limits";
import { scheduleBackgroundTask } from "../utils/background-task";
import { createLogger } from "../utils/logger";

/**
 * A rough monthly count of Cloudflare Images transformations, so phone-sized
 * photo copies stay within the site's own monthly number, IMAGES_MONTHLY_BUDGET.
 *
 * The plan includes 5,000 unique transformations per calendar month and bills
 * those past it (https://developers.cloudflare.com/images/pricing/). The safety
 * re-encode of every uploaded photo is one transformation and each copy is
 * another. Copies stop at the budget; re-encodes never do, because no photo is
 * published without one.
 *
 * The count lives in the existing KV namespace OTP_RATE_LIMITS under its own
 * key per UTC month (no new service). KV reads can be up to about a minute
 * old and a key takes about one write per second, so the count is
 * approximate: uploads within the same minute can lose increments (it
 * undercounts, never overcounts). If Cloudflare answers a re-encode with error
 * 9422 (no transformations left, which a plan without billing gives), the count
 * is set to the budget, so copies stop for the rest of the month. Re-encodes of
 * verification images are counted too.
 * When the count cannot be read on Workers, or is damaged, no copies are made
 * (re-encodes still run). Outside Workers (local development, tests, CI) sharp
 * does the work and there is no allowance, so copies are always allowed and
 * nothing is counted.
 */

const KEY_PREFIX = "images-transformations:";
/** Long enough to outlive its month, short enough to clean itself up. */
const COUNTER_TTL_SECONDS = 40 * 24 * 60 * 60;

const log = createLogger("ImagesAllowance");

/** The counter key of the calendar month (UTC) that `now` falls in. */
export function imagesUsageKey(now: Date): string {
  return `${KEY_PREFIX}${now.toISOString().slice(0, 7)}`;
}

/** A damaged count reads as the whole budget, so copies stop (fail closed). */
function parseCount(raw: string | null): number {
  const count = raw === null ? 0 : Number(raw);
  return Number.isSafeInteger(count) && count >= 0 ? count : IMAGES_MONTHLY_BUDGET;
}

export interface ImagesAllowance {
  /** Whether `copies` more transformations still fit under the monthly budget.
   * Reads the month's count on first use. */
  allowsCopies(copies: number): Promise<boolean>;
  /** Add transformations made by this request (saved by `save`). */
  add(transformations: number): void;
  /** Store this request's transformations with one write. Never throws. */
  save(): Promise<void>;
  /** None are left (error 9422): set the month's count to the budget, so
   * copies stop even if the count had lagged. Never throws. */
  markUsedUp(): Promise<void>;
}

const OUTSIDE_WORKERS: ImagesAllowance = {
  allowsCopies: async () => true,
  add: () => {},
  save: async () => {},
  markUsedUp: async () => {},
};

function failure(error: unknown) {
  return { error: error instanceof Error ? error.message : String(error) };
}

/** This month's count for one request. Never throws. */
export async function openImagesAllowance(now = new Date()): Promise<ImagesAllowance> {
  const store = await counterStore();
  if (store === null) return OUTSIDE_WORKERS;
  if (!store) log.warn("Images usage counter binding missing; photo copies skipped");
  const key = imagesUsageKey(now);
  let pending = 0;
  let counted: Promise<number | null> | undefined;
  const read = () =>
    (counted ??= store
      ? store.get(key).then(parseCount, (error: unknown) => {
          log.warn("Images usage count unavailable; photo copies skipped", failure(error));
          return null;
        })
      : Promise.resolve(null));
  const write = async (next: (latest: number) => number, what: string) => {
    if (!store) return;
    try {
      // Re-read just before writing; KV is eventually consistent, so the count
      // stays approximate (see above).
      const count = next(parseCount(await store.get(key)));
      await store.put(key, String(count), { expirationTtl: COUNTER_TTL_SECONDS });
      // The photo alerts (owner decision Q6), once a month each, after the response.
      if (count >= PHOTOS_MONTHLY_ALERT_AT)
        scheduleBackgroundTask(
          Promise.all([import("../monitoring/cost-alerts"), import("../services/email")]).then(
            ([alerts, email]) =>
              alerts.notePhotoTransformations(count, now, email.sendStaffOperationsEmail)
          ),
          "photo cost alert"
        );
    } catch (error) {
      log.warn(what, failure(error));
    }
  };
  return {
    async allowsCopies(copies) {
      const count = await read();
      if (count === null) return false;
      const allowed = count + pending + copies <= IMAGES_MONTHLY_BUDGET;
      if (!allowed)
        log.warn("Photo copies paused: monthly Images budget reached", {
          counted: count + pending,
          budget: IMAGES_MONTHLY_BUDGET,
        });
      return allowed;
    },
    add(transformations) {
      pending += transformations;
    },
    async save() {
      if (pending <= 0) return;
      const saving = pending;
      pending = 0;
      await write((latest) => latest + saving, "Images usage count not saved");
    },
    async markUsedUp() {
      await write(
        (latest) => Math.max(latest, IMAGES_MONTHLY_BUDGET),
        "Images usage count not marked used up"
      );
    },
  };
}

/** Count transformations made outside a photo upload (verification images). */
export async function recordImagesTransformations(transformations: number): Promise<void> {
  const allowance = await openImagesAllowance();
  allowance.add(transformations);
  await allowance.save();
}
