import { redirect } from "next/navigation";
import Link from "next/link";
import { Eye, TrendingUp, MessageSquare, Package, BarChart3, Shuffle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/page-header";
import { readFoundationPostPerformance } from "@/lib/foundation/post-performance";
import { describeTaps, type PostTaps } from "@/lib/dashboard/describe-taps";
import {
  readFoundationServerSession,
  readFoundationServerUser,
} from "@/lib/foundation/server-session";
import { readRestoredPostManager } from "@/lib/foundation/post-manager";
import {
  buildDashboardItems,
  groupDashboardItems,
  replacedRejectedIds,
} from "@/lib/dashboard/owner-post-items";
import {
  oneDecimal,
  perPostRows,
  timesLabel,
  type PerPostRow,
} from "@/lib/dashboard/performance-rows";
import { AREA_LABELS as SECTION_LABELS } from "@/types/enums";

export const metadata = {
  title: "Performance",
  description: "Track your post views, enquiries, and performance on VerifyMzansi.",
};

const ENGAGEMENT_METRICS: ReadonlyArray<[string, string]> = [
  ["impression", "Appearances in lists"],
  ["detail_view", "Post opens"],
  ["whatsapp_click", "WhatsApp clicks"],
  ["phone_click", "Phone clicks"],
  ["website_click", "Website clicks"],
  ["directions_click", "Directions clicks"],
  ["booking_click", "Booking clicks"],
  ["ticket_click", "Ticket clicks"],
  ["order_click", "Order clicks"],
  ["app_click", "App clicks"],
  ["social_click", "Social page clicks"],
  ["showroom_appearance", "Showroom appearances"],
  ["organisation_directory_appearance", "Organisation directory"],
  ["search_appearance", "Search appearances"],
  ["homepage_appearance", "Homepage appearances"],
  ["share", "Share actions"],
  ["save", "Saves"],
];

const SOURCE_LABELS: Record<string, string> = {
  direct: "Direct or unknown",
  internal: "Within VerifyMzansi",
  search: "Search engines",
  social: "Social media",
  referral: "Other websites",
};

const AREA_LABELS: Record<string, string> = {
  market: "Mzansi Market",
  business: "Mzansi Business",
  tourism_events: "Tourism & Events",
};

type Engagement = {
  totals: Map<string, number>;
  /** Counted views in the last 30 days: one per visitor per post a day. */
  views: number;
  posts: PerPostRow[];
  /** The older database read listed only the 10 most active posts. */
  cutShort: boolean;
  taps: Map<string, PostTaps | null>;
  sources: Array<{ source: string; events: number }>;
};

const SHOWROOM_LABELS: Record<string, string> = {
  home: "Home showroom",
  business: "Mzansi Business showroom",
  market: "Mzansi Market showroom",
  tourism: "Tourism & Events showroom",
};

type FairShareRow = {
  key: string;
  title: string;
  surface: string;
  appearances: number;
  fairShare: number;
  eligiblePosts: number;
};

/**
 * The owner's figures from the live backend's one read
 * (api.get_my_post_performance, 20261121100028_post_performance_stats.sql):
 * the owner's own posts only. Views and engaged views are all time; the rest
 * covers the last 30 days, and showroom turns the last 7 days next to the fair
 * share (the average for every live post in that showroom).
 */
/**
 * The owner's posts as My posts counts them: every post except a rejected one
 * already replaced by a corrected copy, and the live ones. Null when the list
 * cannot be read (the page then uses the performance read's own counts).
 */
async function readPostCounts(
  api: Awaited<ReturnType<typeof readFoundationServerSession>>["api"],
  accountId: string
) {
  try {
    const manager = await readRestoredPostManager(api, accountId);
    const [listings, businesses, promotions] = manager.responses;
    const items = buildDashboardItems(listings.data, businesses.data, promotions.data);
    const replaced = replacedRejectedIds(items);
    const live = groupDashboardItems(items).active;
    return {
      posts: items.filter((item) => !replaced.has(item.id)).length,
      live: live.map((item) => ({
        id: item.id,
        title: item.title,
        area: SECTION_LABELS[item.area],
      })),
    };
  } catch {
    return null;
  }
}

async function loadPerformance() {
  const { api, account } = await readFoundationServerSession();
  const [performance, counts] = await Promise.all([
    readFoundationPostPerformance(api),
    readPostCounts(api, account.account_id),
  ]);
  const { unique_viewers: views30, ...totals } = performance.last_30_days;
  const { rows, cutShort } = perPostRows(
    performance.top_posts.map((post) => ({
      key: post.post_id,
      title: post.title ?? "",
      area: AREA_LABELS[post.area] ?? "",
      appearances: post.appearances,
      // The read's "views" are post opens (every open of the post's page);
      // its "unique_viewers" are counted views (one per visitor a day).
      opens: post.views,
      views: post.unique_viewers,
      contacts: post.contacts,
      saves: post.saves,
      shares: post.shares,
    })),
    counts?.live ?? []
  );
  const engagement: Engagement = {
    totals: new Map(Object.entries(totals)),
    views: views30,
    posts: rows,
    cutShort,
    taps: new Map(performance.top_posts.map((post) => [post.post_id, post.taps ?? null])),
    sources: performance.sources.map((row) => ({ source: row.source, events: row.views })),
  };
  const fairShare: FairShareRow[] = performance.showroom_turns
    .map((row) => ({
      key: `${row.surface}:${row.post_id}`,
      title: row.title || "Untitled post",
      surface: row.surface,
      appearances: row.appearances,
      fairShare: row.fair_share,
      eligiblePosts: row.eligible_posts,
    }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.surface.localeCompare(b.surface));
  return { performance, engagement, fairShare, counts };
}

export default async function MetricsPage() {
  const user = await readFoundationServerUser();
  if (!user) redirect("/login");

  const { performance, engagement, fairShare, counts } = await loadPerformance();
  const leadCount = performance.leads;
  const totalViews = performance.views;
  const engagedViews = performance.engaged_views;

  const conversionRate =
    totalViews > 0 ? (((leadCount || 0) / totalViews) * 100).toFixed(1) : "0.0";

  const engagementTotal = [...engagement.totals.values()].reduce((sum, n) => sum + n, 0);

  // Counted views sit next to post opens, the figure they are compared with.
  const lastThirtyDays = ENGAGEMENT_METRICS.flatMap(([key, label]) => [
    { key, label, value: engagement.totals.get(key) ?? 0 },
    ...(key === "detail_view" ? [{ key: "views", label: "Views", value: engagement.views }] : []),
  ]);

  const stats = [
    {
      label: "Posts",
      value: counts?.posts ?? performance.posts,
      icon: Package,
      description: `${counts?.live.length ?? performance.live_posts} live`,
      tone: "area-market-tile",
    },
    {
      label: "Views, all time",
      value: totalViews.toLocaleString("en-ZA"),
      icon: Eye,
      note: "One view per visitor a day for each post",
      description: `${engagedViews.toLocaleString("en-ZA")} stayed or interacted`,
      tone: "area-business-tile",
    },
    {
      label: "Enquiries",
      value: leadCount || 0,
      icon: MessageSquare,
      description: "Direct contact requests",
      tone: "bg-brand-gold-100 text-meaning-star dark:bg-brand-gold-400/15",
    },
    {
      label: "Enquiry rate",
      value: `${conversionRate}%`,
      icon: TrendingUp,
      description: "Enquiries per view",
      tone: "area-tourism-tile",
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Performance"
        description="How your posts are doing."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Performance" }]}
      />

      {/* Stats Grid */}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <li
              key={stat.label}
              className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-3.5 elev-xs sm:p-4"
            >
              <span
                aria-hidden="true"
                className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${stat.tone}`}
              >
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block font-display text-xl font-bold leading-none tabular-nums sm:text-2xl">
                  {stat.value}
                </span>
                <span className="mt-1 block text-xs font-medium text-muted-foreground sm:text-sm">
                  {stat.label}
                  <span className="hidden sm:inline"> ({stat.description.toLowerCase()})</span>
                </span>
                {stat.note ? (
                  <span className="mt-0.5 block text-xs text-muted-foreground">{stat.note}</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>

      <Card>
        <CardHeader className="pb-4">
          <CardTitle as="h2" className="flex items-center gap-2 text-lg">
            <BarChart3 aria-hidden="true" className="h-5 w-5 text-muted-foreground" />
            Last 30 days
          </CardTitle>
        </CardHeader>
        <CardContent>
          {engagementTotal === 0 ? (
            <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
              <span aria-hidden="true" className="empty-state-icon">
                <BarChart3 className="h-6 w-6" />
              </span>
              <p className="mt-3 text-sm font-semibold text-foreground">No activity yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Views and clicks show here once people find your posts.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {lastThirtyDays.map(({ key, label, value }) => (
                  <div
                    key={key}
                    className="rounded-xl border border-border/70 bg-background/50 p-3"
                  >
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-display text-xl font-semibold tabular-nums">
                      {value.toLocaleString("en-ZA")}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">
                Views count each visitor once a day per post: on the post&apos;s page, in
                full-screen, or when its video plays on a card for 2 seconds. Post opens count every
                time a post&apos;s page was opened, so one visitor can open a post more than once.
              </p>

              {engagement.posts.length > 0 ? (
                <section aria-labelledby="per-post-heading">
                  <h3 id="per-post-heading" className="mb-2 text-sm font-semibold">
                    By post
                  </h3>
                  {engagement.cutShort ? (
                    <p className="mb-2 text-xs text-muted-foreground">
                      Showing your 10 most active posts.
                    </p>
                  ) : null}
                  <ul className="grid gap-3 md:grid-cols-2">
                    {engagement.posts.map((post) => (
                      <li
                        key={post.key}
                        className="rounded-xl border border-border/70 bg-background/50 p-3"
                      >
                        <p className="truncate font-medium">{post.title || "Untitled post"}</p>
                        <p className="text-xs text-muted-foreground">{post.area}</p>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          {(
                            [
                              ["Appearances", post.appearances],
                              ["Views", post.views],
                              ["Opens", post.opens],
                              ["Contacts", post.contacts],
                              ["Saves", post.saves],
                              ["Share actions", post.shares],
                            ] as const
                          ).map(([label, value]) => (
                            <div key={label}>
                              <dt className="text-muted-foreground">{label}</dt>
                              <dd className="font-semibold tabular-nums">
                                {value.toLocaleString("en-ZA")}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        {describeTaps(engagement.taps.get(post.key) ?? null) ? (
                          <p className="mt-2 text-xs text-muted-foreground">
                            {describeTaps(engagement.taps.get(post.key) ?? null)}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {engagement.sources.length > 0 ? (
                <section aria-labelledby="traffic-heading">
                  <h3 id="traffic-heading" className="mb-2 text-sm font-semibold">
                    Where post opens came from
                  </h3>
                  <ul className="space-y-1 text-sm">
                    {engagement.sources.map((row) => (
                      <li
                        key={row.source}
                        className="flex justify-between gap-3 border-b border-border/60 py-2"
                      >
                        <span>{SOURCE_LABELS[row.source] ?? row.source}</span>
                        <span className="tabular-nums">{row.events.toLocaleString("en-ZA")}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>
      {fairShare.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle as="h2" className="flex items-center gap-2 text-lg">
              <Shuffle aria-hidden="true" className="h-5 w-5 text-muted-foreground" />
              Showroom turns, last 7 days
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Every live post gets a fair turn. Posts seen least go next, new posts get a 3-day head
              start, and visitors see posts from their own city and province first, mixed with the
              rest of South Africa. Likes help a little but never jump the queue.{" "}
              <Link href="/help/showroom" className="font-medium underline underline-offset-2">
                How the showroom works
              </Link>
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/60 text-sm">
              {fairShare.map((row) => (
                <li
                  key={row.key}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{row.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {SHOWROOM_LABELS[row.surface] ?? row.surface} · {row.eligiblePosts} live posts
                    </span>
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="font-semibold">{row.appearances.toLocaleString("en-ZA")}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {timesLabel(row.appearances)} · fair share {oneDecimal(row.fairShare)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
