import "server-only";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";

/**
 * Website traffic and errors from Cloudflare's GraphQL Analytics API, for the
 * admin home only (plan B3, owner cut 11). Read with the Worker secret
 * CF_ANALYTICS_API_TOKEN, a custom API token holding only Account Analytics
 * Read and Zone Analytics Read for this account and the verifymzansi.com zone,
 * beside the plain variables CF_ACCOUNT_ID and MEDIA_CACHE_ZONE_ID. Without
 * them the card says "Not connected"; a slow or failed answer says "Could not
 * load". It never throws to the page, never caches, and never logs or returns
 * the token.
 */

const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
/** The production Worker (wrangler.toml `name`). */
const SCRIPT_NAME = "verifymzansi";
const TIMEOUT_MS = 4000;
const DAY_MS = 86_400_000;
const log = createLogger("CloudflareMonitoring");

export type TrafficFigures = {
  visitors: number;
  pageViews: number;
  requests: number;
  serverErrors: number;
};
export type CloudflareTraffic =
  | { status: "not_connected" }
  | { status: "error" }
  | { status: "ok"; today: TrafficFigures; week: TrafficFigures };

const QUERY = `query Traffic($zone: string!, $account: string!, $since: Date!, $until: Date!, $dayStart: Time!, $weekStart: Time!, $now: Time!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequests1dGroups(limit: 8, filter: { date_geq: $since, date_leq: $until }) {
        dimensions { date }
        sum { requests pageViews }
        uniq { uniques }
      }
    }
    accounts(filter: { accountTag: $account }) {
      day: workersInvocationsAdaptive(limit: 1, filter: { scriptName: "${SCRIPT_NAME}", datetime_geq: $dayStart, datetime_leq: $now }) {
        sum { requests errors }
      }
      week: workersInvocationsAdaptive(limit: 1, filter: { scriptName: "${SCRIPT_NAME}", datetime_geq: $weekStart, datetime_leq: $now }) {
        sum { requests errors }
      }
    }
  }
}`;

const count = z.number().int().nonnegative();
const workers = z.array(z.object({ sum: z.object({ requests: count, errors: count }) })).max(1);
const answer = z.object({
  data: z.object({
    viewer: z.object({
      zones: z
        .array(
          z.object({
            httpRequests1dGroups: z
              .array(
                z.object({
                  dimensions: z.object({ date: z.iso.date() }),
                  sum: z.object({ requests: count, pageViews: count }),
                  uniq: z.object({ uniques: count }),
                })
              )
              .max(8),
          })
        )
        .length(1),
      accounts: z.array(z.object({ day: workers, week: workers })).length(1),
    }),
  }),
  errors: z.null().optional(),
});

const errorsOf = (rows: z.infer<typeof workers>) => rows[0]?.sum.errors ?? 0;

export async function readCloudflareTraffic(
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
  fetchImpl: typeof fetch = fetch
): Promise<CloudflareTraffic> {
  const token = env.CF_ANALYTICS_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  const zone = env.MEDIA_CACHE_ZONE_ID;
  if (
    !token ||
    !account ||
    !zone ||
    !/^[0-9a-f]{32}$/.test(account) ||
    !/^[0-9a-f]{32}$/.test(zone)
  )
    return { status: "not_connected" };
  const until = new Date(now).toISOString().slice(0, 10);
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          zone,
          account,
          since: new Date(now - 6 * DAY_MS).toISOString().slice(0, 10),
          until,
          dayStart: new Date(now - DAY_MS).toISOString(),
          weekStart: new Date(now - 7 * DAY_MS).toISOString(),
          now: new Date(now).toISOString(),
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn("Cloudflare analytics refused", { status: response.status });
      return { status: "error" };
    }
    const parsed = answer.safeParse(await response.json());
    if (!parsed.success) {
      log.warn("Cloudflare analytics answer not understood");
      return { status: "error" };
    }
    const days = parsed.data.data.viewer.zones[0].httpRequests1dGroups;
    const { day, week } = parsed.data.data.viewer.accounts[0];
    const today = days.find((d) => d.dimensions.date === until);
    return {
      status: "ok",
      today: {
        visitors: today?.uniq.uniques ?? 0,
        pageViews: today?.sum.pageViews ?? 0,
        requests: today?.sum.requests ?? 0,
        serverErrors: errorsOf(day),
      },
      week: {
        // Unique visitors are counted per day; the week adds the days up.
        visitors: days.reduce((total, d) => total + d.uniq.uniques, 0),
        pageViews: days.reduce((total, d) => total + d.sum.pageViews, 0),
        requests: days.reduce((total, d) => total + d.sum.requests, 0),
        serverErrors: errorsOf(week),
      },
    };
  } catch (error) {
    log.warn("Cloudflare analytics unavailable", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { status: "error" };
  }
}
