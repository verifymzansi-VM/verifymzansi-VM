import Link from "next/link";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { growthPostHref, readStaffGrowth, type StaffGrowth } from "@/lib/foundation/staff-growth";
import { readWebVisits, type WebVisits } from "@/lib/monitoring/web-analytics";
import { createLogger } from "@/lib/utils/logger";
import { formatFigure, type GrowthSeries } from "./growth-chart-data";
import { GrowthCharts } from "./growth-charts";
import { formatCount, SectionHeading } from "./home-cards";

/**
 * Growth (admins only; the database refuses everyone else). Home shows the six
 * totals; the Growth page adds graphs where a day-by-day record exists, the ID
 * check stages and the most popular pages and posts. Visits come from
 * Cloudflare Web Analytics. Totals only, never people.
 * The two sources are read on their own: one that cannot be read says "Not
 * available", never 0.
 */

const NOT_AVAILABLE = "Not available";
const log = createLogger("AdminGrowth");

function Total({
  label,
  value,
  children,
}: {
  label: string;
  value: string | null;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3 sm:p-4">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd>
        <p
          className={
            value === null
              ? "text-base font-medium text-muted-foreground"
              : "break-words text-2xl font-semibold sm:text-3xl"
          }
        >
          {value ?? NOT_AVAILABLE}
        </p>
        {children && <p className="text-xs text-muted-foreground">{children}</p>}
      </dd>
    </div>
  );
}

const STAGES: Array<[keyof StaffGrowth["identity"], string, string]> = [
  ["not_started", "Not started", "Has an account, has not begun the ID check"],
  ["in_progress", "In progress", "Busy with the check now (within 24 hours)"],
  ["stopped", "Stopped", "Began, but did not finish"],
  ["with_staff", "Waiting for staff", "Sent in, waiting for our decision"],
  ["declined", "Declined or sent back", "The last try was not accepted"],
  ["verified", "Verified", "ID accepted"],
];

function IdentityStages({ growth }: { growth: StaffGrowth | null }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="font-semibold">ID checks</h3>
      <p className="text-xs text-muted-foreground">
        Where every account stands now. We keep no day-by-day record of this, so there is no graph.
      </p>
      {growth ? (
        <dl className="mt-3 divide-y">
          {STAGES.map(([stage, label, meaning]) => (
            <div key={stage} className="flex items-center justify-between gap-4 py-2">
              <dt className="min-w-0 text-sm">
                {label}
                <span className="block text-xs text-muted-foreground">{meaning}</span>
              </dt>
              <dd className="text-lg font-semibold tabular-nums">
                {formatCount(growth.identity[stage])}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{NOT_AVAILABLE}</p>
      )}
    </div>
  );
}

function TopList({
  title,
  description,
  items,
  empty,
}: {
  title: string;
  description: string;
  items: Array<{ key: string; label: string; href: string | null; count: number }> | null;
  empty: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground">{description}</p>
      {!items ? (
        <p className="mt-3 text-sm text-muted-foreground">{NOT_AVAILABLE}</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ol className="mt-2 divide-y">
          {items.map((item) => (
            <li key={item.key} className="flex min-h-11 items-center justify-between gap-3 text-sm">
              {item.href ? (
                <Link
                  href={item.href}
                  prefetch={false}
                  className="flex min-h-11 min-w-0 items-center text-link underline-offset-4 hover:underline"
                >
                  <span className="line-clamp-2 break-words">{item.label}</span>
                </Link>
              ) : (
                <span className="min-w-0">{item.label}</span>
              )}
              <span className="shrink-0 font-semibold tabular-nums">{formatCount(item.count)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function seriesOf(growth: StaffGrowth | null, visits: WebVisits): GrowthSeries[] {
  const series: GrowthSeries[] = [];
  if (visits.status === "ok")
    series.push({
      key: "visits",
      title: "Visits",
      meaning:
        "Someone opened the site from a link, a search or by typing the address. One person can make several visits.",
      unit: "count",
      firstDay: visits.firstDay,
      since: visits.since,
      daily: visits.daily,
      estimated: visits.estimated,
    });
  if (growth) {
    const { first_day: firstDay } = growth;
    series.push(
      {
        key: "accounts",
        title: "New accounts",
        meaning: "Accounts still open today, on the day they were created.",
        unit: "count",
        firstDay,
        since: growth.accounts.since,
        daily: growth.accounts.daily,
      },
      {
        key: "views",
        title: "Post views",
        meaning: "One per browser per post a day, without owners and staff.",
        unit: "count",
        firstDay,
        since: growth.views.since,
        daily: growth.views.daily,
      },
      {
        key: "likes",
        title: "Likes",
        meaning: "Likes still in place, on the day they were given. A like taken back is gone.",
        unit: "count",
        firstDay,
        since: growth.likes.since,
        daily: growth.likes.daily,
      },
      {
        key: "sales",
        title: "Sales",
        meaning: "Money received less refunds, on the day it was paid.",
        unit: "cents",
        firstDay,
        since: growth.sales.since,
        daily: growth.sales.daily_cents,
      }
    );
  }
  return series;
}

interface Figures {
  growth: StaffGrowth | null;
  visits: WebVisits;
}

function Totals({ growth, visits }: Figures) {
  const live = growth && growth.posts.market + growth.posts.business + growth.posts.tourism_events;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      <Total
        label="Visits in the last 30 minutes"
        value={visits.status === "ok" ? formatCount(visits.recent) : null}
      >
        {visits.status === "ok"
          ? "Not live: a visit takes up to about 10 minutes to show here."
          : visits.status === "not_connected"
            ? "Cloudflare is not connected."
            : "Cloudflare did not answer."}
      </Total>
      <Total label="Accounts" value={growth && formatCount(growth.accounts.total)}>
        {growth && `${formatCount(growth.accounts.unconfirmed)} have not confirmed their email`}
      </Total>
      <Total label="Live posts" value={live === null ? null : formatCount(live)}>
        {growth &&
          `Market ${formatCount(growth.posts.market)} · Business ${formatCount(growth.posts.business)} · Tourism & Events ${formatCount(growth.posts.tourism_events)}`}
      </Total>
      <Total label="Post views" value={growth && formatCount(growth.views.total)}>
        {growth && "Since counting began"}
      </Total>
      <Total label="Likes" value={growth && formatCount(growth.likes.total)}>
        {growth && "In place now"}
      </Total>
      <Total label="Sales" value={growth && formatFigure(growth.sales.total_cents, "cents")}>
        {growth &&
          `${formatCount(growth.sales.payments)} ${growth.sales.payments === 1 ? "payment" : "payments"}, less refunds`}
      </Total>
    </dl>
  );
}

/** The Growth page's figures, read or not. */
export function GrowthPanel({ growth, visits }: Figures) {
  const missing = [
    ...(growth ? [] : ["New accounts, post views, likes and sales"]),
    ...(visits.status === "ok" ? [] : ["Visits"]),
  ];
  const posts = (list: StaffGrowth["posts"]["most_viewed"]) =>
    list.map((p) => ({ key: p.id, label: p.title, href: growthPostHref(p), count: p.count }));
  return (
    <section className="space-y-4" aria-labelledby="growth-figures">
      <div id="growth-figures">
        <SectionHeading title="Totals and graphs" description="Totals only, never people." />
      </div>
      <Totals growth={growth} visits={visits} />

      <div className="space-y-3">
        <h3 className="font-semibold">Day by day</h3>
        {missing.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {NOT_AVAILABLE}: {missing.join("; ")}.
          </p>
        )}
        {missing.length < 2 && <GrowthCharts series={seriesOf(growth, visits)} />}
        {visits.status === "ok" && (
          <p className="text-xs text-muted-foreground">
            Visits come from Cloudflare Web Analytics, which does not count visitors in Europe and
            the United Kingdom. &ldquo;About&rdquo; means Cloudflare worked the figure out from a
            sample.
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <IdentityStages growth={growth} />
        <TopList
          title="Top pages"
          description="Page views of our public pages in the last 28 days, estimated by Cloudflare."
          empty="No page views in this period."
          items={
            visits.status === "ok"
              ? visits.pages.map((p) => ({
                  key: p.label,
                  label: p.label,
                  href: p.href,
                  count: p.views,
                }))
              : null
          }
        />
        <TopList
          title="Most viewed posts"
          description="Live posts, views in the last 28 days."
          empty="No views in this period."
          items={growth && posts(growth.posts.most_viewed)}
        />
        <TopList
          title="Most liked posts"
          description="Live posts, likes given in the last 28 days."
          empty="No likes in this period."
          items={growth && posts(growth.posts.most_liked)}
        />
      </div>
    </section>
  );
}

/** Reads both sources, each on its own (admins only; the page decides). */
async function readFigures(): Promise<Figures> {
  const [growth, visits] = await Promise.all([
    readFoundationServerSession()
      .then(({ api }) => readStaffGrowth(api))
      .catch(() => {
        log.warn("Growth figures unavailable");
        return null;
      }),
    readWebVisits(),
  ]);
  return { growth, visits };
}

export async function GrowthSection() {
  return <GrowthPanel {...await readFigures()} />;
}

/** Home's part: the six totals and the way to the rest. */
export async function GrowthSummary() {
  const figures = await readFigures();
  return (
    <section className="space-y-4" aria-labelledby="home-growth">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div id="home-growth">
          <SectionHeading title="Growth" />
        </div>
        <Link
          href="/admin/growth"
          className="inline-flex min-h-11 items-center text-sm font-medium text-link underline-offset-4 hover:underline"
        >
          See graphs and top posts
        </Link>
      </div>
      <Totals {...figures} />
    </section>
  );
}

function TotalsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl border bg-muted/40" />
      ))}
    </div>
  );
}

export function GrowthSkeleton() {
  return (
    <section className="space-y-4" aria-label="Totals and graphs" aria-busy="true">
      <SectionHeading title="Totals and graphs" description="Totals only, never people." />
      <TotalsSkeleton />
    </section>
  );
}

export function GrowthSummarySkeleton() {
  return (
    <section className="space-y-4" aria-label="Growth" aria-busy="true">
      <SectionHeading title="Growth" />
      <TotalsSkeleton />
    </section>
  );
}
