/**
 * The free-plan thresholds and the shared counter store that the email
 * service, the photo allowance (../media/images-allowance.ts) and the cost
 * alerts (./cost-alerts.ts) all read. Kept here, with no imports of those
 * modules, so none of them imports another in a loop.
 */

/** The free-plan cost alert's threshold (owner decision Q6; the free plan
 * sends 100 a day): ./cost-alerts.ts. */
export const EMAILS_DAILY_ALERT_AT = 80;

/** Cloudflare Images Free: unique transformations per calendar month. */
export const IMAGES_FREE_MONTHLY_TRANSFORMATIONS = 5000;

/** The free-plan cost alert's threshold (owner decision Q6, ./cost-alerts.ts);
 * below it no alert code is loaded. */
export const PHOTOS_MONTHLY_ALERT_AT = 4000;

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
