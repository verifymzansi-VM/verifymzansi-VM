/**
 * The cost thresholds and the shared counter store that the email
 * service, the photo allowance (../media/images-allowance.ts) and the cost
 * alerts (./cost-alerts.ts) all read. Kept here, with no imports of those
 * modules, so none of them imports another in a loop.
 */

/** The free-plan cost alert's threshold (owner decision Q6; the free plan
 * sends 100 a day): ./cost-alerts.ts. */
export const EMAILS_DAILY_ALERT_AT = 80;

/** Unique Cloudflare Images transformations included each calendar month; past
 * it each 1,000 costs US$0.50 (https://developers.cloudflare.com/images/pricing/). */
export const IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS = 5000;

/** The site's own monthly number: small photo copies stop here, so they never
 * cost more than about US$10 a month. Change it here. */
export const IMAGES_MONTHLY_BUDGET = 25_000;

/** The first photo alert (owner decision Q6, ./cost-alerts.ts), before the
 * included transformations run out; below it no alert code is loaded. */
export const PHOTOS_MONTHLY_ALERT_AT = 4000;

/** The second photo alert: 80% of the monthly budget. */
export const PHOTOS_BUDGET_ALERT_AT = IMAGES_MONTHLY_BUDGET * 0.8;

interface CounterStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
}

function isCounterStore(value: unknown): value is CounterStore {
  const store = value as { get?: unknown; put?: unknown } | null;
  return !!store && typeof store.get === "function" && typeof store.put === "function";
}

/** null: not on Workers. undefined: on Workers without the KV binding.
 * Holds the photo counter (../media/images-allowance.ts) and the free-plan
 * cost alerts' memory (./cost-alerts.ts). */
export async function counterStore(): Promise<CounterStore | null | undefined> {
  let environment: Record<string, unknown>;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    environment = (await getCloudflareContext({ async: true })).env as Record<string, unknown>;
  } catch {
    return null;
  }
  return isCounterStore(environment.OTP_RATE_LIMITS) ? environment.OTP_RATE_LIMITS : undefined;
}
