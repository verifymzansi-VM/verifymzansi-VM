import "server-only";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";

/**
 * Visits from Cloudflare Web Analytics, for the admin Home only: page loads in
 * real browsers, counted without cookies. Read with the same Worker secret and
 * account as the traffic card (./cloudflare.ts): CF_ANALYTICS_API_TOKEN needs
 * Account Analytics Read. Cloudflare leaves out visitors in the EEA, the United
 * Kingdom and Switzerland, and answers long periods from a sample, so older
 * days are estimates. Staff pages and known bots are left out here.
 *
 * It never throws to the page and never logs or returns the token. A finished
 * answer is kept for a minute, because Home refreshes itself.
 */

const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const HOST = "verifymzansi.com";
/** Three months of hours take Cloudflare a few seconds; the page streams it in. */
const TIMEOUT_MS = 9000;
const KEEP_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SAST_OFFSET_MS = 2 * HOUR_MS;
const DAYS = 90;
const POPULAR_DAYS = 28;
export const RECENT_MINUTES = 30;
const log = createLogger("WebAnalytics");

export type WebVisits =
  | { status: "not_connected" }
  | { status: "error" }
  | {
      status: "ok";
      /** Visits in the last 30 minutes. */
      recent: number;
      firstDay: string;
      /** The first day with a visit; null when there is none. */
      since: string | null;
      /** Visits of each of the last 90 South African days. */
      daily: number[];
      /** Days (from the first) whose figures Cloudflare estimated from a sample. */
      estimated: boolean[];
      /** Most opened public pages of the last 28 days. */
      pages: Array<{ label: string; href: string | null; views: number }>;
    };

/** The public pages the list may name. Paths come from browsers, so nothing else is shown. */
const PAGES: Record<string, string> = {
  "/": "Home page",
  "/mzansi-market": "Mzansi Market",
  "/mzansi-business": "Mzansi Business",
  "/tourism-events": "Tourism & Events",
  "/promotions": "Promotions",
  "/search": "Search",
  "/video-mode": "Video mode",
  "/pricing": "Pricing",
  "/advertise": "Advertise",
  "/sponsors": "Sponsors",
  "/partner-programme": "Partner programme",
  "/organisations/register": "Register an organisation",
  "/verification": "Verification",
  "/login": "Log in",
  "/register": "Create an account",
  "/post/create": "Create a post",
  "/about": "About",
  "/help": "Help",
  "/contact": "Contact",
  "/safety": "Safety",
  "/trust-safety": "Trust and safety",
  "/install": "Install the app",
  "/terms": "Terms",
  "/privacy": "Privacy",
};
/** Single posts are added up per area; the post lists name them. */
const POST_PAGES: Array<[RegExp, string]> = [
  [/^\/listing\/[^/]+$/, "All Market posts"],
  [/^\/mzansi-business\/[^/]+$/, "All Business posts"],
  [/^\/tourism-events\/[^/]+$/, "All Tourism & Events posts"],
  [/^\/organisation\/[^/]+$/, "All organisation pages"],
];

const COMMON = `requestHost: "${HOST}", bot: 0, requestPath_notlike: "/admin%"`;
const hours = (alias: string, from: string, to: string) =>
  `${alias}: rumPageloadEventsAdaptiveGroups(limit: 3000, filter: { datetime_geq: ${from}, datetime_lt: ${to}, ${COMMON} }) {
        sum { visits }
        avg { sampleInterval }
        dimensions { datetimeHour }
      }`;
const QUERY = `query Visits($account: string!, $start: Time!, $week: Time!, $popular: Time!, $recent: Time!, $now: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      ${hours("earlier", "$start", "$week")}
      ${hours("lately", "$week", "$now")}
      pages: rumPageloadEventsAdaptiveGroups(limit: 1000, orderBy: [count_DESC], filter: { datetime_geq: $popular, datetime_lt: $now, ${COMMON} }) {
        count
        dimensions { requestPath }
      }
      recent: rumPageloadEventsAdaptiveGroups(limit: 1, filter: { datetime_geq: $recent, datetime_lt: $now, ${COMMON} }) {
        sum { visits }
      }
    }
  }
}`;

const count = z.number().int().nonnegative();
const hourRows = z
  .array(
    z.object({
      sum: z.object({ visits: count }),
      avg: z.object({ sampleInterval: z.number().nonnegative() }),
      dimensions: z.object({ datetimeHour: z.iso.datetime() }),
    })
  )
  .max(3000);
const answer = z.object({
  data: z.object({
    viewer: z.object({
      accounts: z
        .array(
          z.object({
            earlier: hourRows,
            lately: hourRows,
            pages: z
              .array(z.object({ count, dimensions: z.object({ requestPath: z.string() }) }))
              .max(1000),
            recent: z.array(z.object({ sum: z.object({ visits: count }) })).max(1),
          })
        )
        .length(1),
    }),
  }),
  errors: z.null().optional(),
});

function topPages(rows: z.infer<typeof answer>["data"]["viewer"]["accounts"][0]["pages"]) {
  const totals = new Map<string, { label: string; href: string | null; views: number }>();
  for (const row of rows) {
    const path = row.dimensions.requestPath.replace(/(.)\/$/, "$1");
    const named = Object.hasOwn(PAGES, path) ? PAGES[path] : undefined;
    const label = named ?? POST_PAGES.find(([pattern]) => pattern.test(path))?.[1];
    if (!label) continue;
    const entry = totals.get(label) ?? { label, href: named ? path : null, views: 0 };
    entry.views += row.count;
    totals.set(label, entry);
  }
  return [...totals.values()].sort((a, b) => b.views - a.views).slice(0, 5);
}

let kept: { at: number; account: string; value: WebVisits } | null = null;
/** For tests: forget the kept answer. */
export const forgetWebVisits = () => {
  kept = null;
};

export async function readWebVisits(
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
  fetchImpl: typeof fetch = fetch
): Promise<WebVisits> {
  const token = env.CF_ANALYTICS_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  if (!token || !account || !/^[0-9a-f]{32}$/.test(account)) return { status: "not_connected" };
  if (kept && kept.account === account && now >= kept.at && now - kept.at < KEEP_MS)
    return kept.value;
  const value = await askCloudflare(token, account, now, fetchImpl);
  kept = { at: now, account, value };
  return value;
}

async function askCloudflare(
  token: string,
  account: string,
  now: number,
  fetchImpl: typeof fetch
): Promise<WebVisits> {
  // The start of today in South Africa, which has no daylight saving.
  const today = Math.floor((now + SAST_OFFSET_MS) / DAY_MS) * DAY_MS - SAST_OFFSET_MS;
  const start = today - (DAYS - 1) * DAY_MS;
  const iso = (ms: number) => new Date(ms).toISOString();
  const saDate = (ms: number) => iso(ms + SAST_OFFSET_MS).slice(0, 10);
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          account,
          start: iso(start),
          // Asked for on its own, a week is short enough to be counted in full.
          week: iso(today - 6 * DAY_MS),
          popular: iso(today - (POPULAR_DAYS - 1) * DAY_MS),
          recent: iso(now - RECENT_MINUTES * 60_000),
          now: iso(now),
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn("Web Analytics refused", { status: response.status });
      return { status: "error" };
    }
    const parsed = answer.safeParse(await response.json());
    if (!parsed.success) {
      log.warn("Web Analytics answer not understood");
      return { status: "error" };
    }
    const { earlier, lately, pages, recent } = parsed.data.data.viewer.accounts[0];
    const daily = Array<number>(DAYS).fill(0);
    const estimated = Array<boolean>(DAYS).fill(false);
    let first = DAYS;
    for (const row of [...earlier, ...lately]) {
      const day = Math.floor((Date.parse(row.dimensions.datetimeHour) - start) / DAY_MS);
      if (day < 0 || day >= DAYS) continue;
      daily[day] += row.sum.visits;
      if (row.avg.sampleInterval > 1) estimated[day] = true;
      first = Math.min(first, day);
    }
    return {
      status: "ok",
      recent: recent[0]?.sum.visits ?? 0,
      firstDay: saDate(start),
      since: first < DAYS ? saDate(start + first * DAY_MS) : null,
      daily,
      estimated,
      pages: topPages(pages),
    };
  } catch (error) {
    log.warn("Web Analytics unavailable", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { status: "error" };
  }
}
