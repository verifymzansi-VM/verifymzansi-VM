import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationStaffCosts } from "@/lib/foundation/staff-costs";
import type { OperationsHealth } from "@/lib/foundation/operations-health";
import { readOperationsHealth } from "@/lib/foundation/staff-waiting-reads";
import { readCloudflareTraffic, type CloudflareTraffic } from "@/lib/monitoring/cloudflare";
import { formatCount, SectionHeading } from "./home-cards";

/**
 * Website health on the admin home (plan B3; owner decisions O1, O2 and cuts
 * 10, 11): traffic and errors from Cloudflare, the database and storage
 * against their plan limits and the services' allowances from our own
 * allowance list (api.staff_cost_overview), and email delivery from our own
 * send list (api.get_staff_operations_health). No new tables, no stored
 * history. Each card stands alone: one that is not set up says "Not
 * connected", one that could not be read says "Could not load", never zero
 * or "All clear".
 */

type Costs = Awaited<ReturnType<typeof readFoundationStaffCosts>>;
type CostLine = Costs["lines"][number];
type Emails = OperationsHealth["emails"];

const NOT_CONNECTED = "Not connected";
const COULD_NOT_LOAD = "Could not load";

function formatBytes(value: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat("en-ZA", { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(size)} ${units[unit]}`;
}

/** "120 MB of 500 MB (24%)", or what is known of it. */
export function usageText(line: CostLine | undefined): string {
  if (!line || line.used === null) return COULD_NOT_LOAD;
  const show = (value: string) =>
    line.unit === "bytes" ? formatBytes(Number(value)) : formatCount(Number(value));
  if (line.free_quantity === null) return show(line.used);
  const percent = Math.round((100 * Number(line.used)) / Number(line.free_quantity));
  return `${show(line.used)} of ${show(line.free_quantity)} (${percent}%)`;
}

function Card({
  title,
  source,
  children,
}: {
  title: string;
  source: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">{source}</p>
      </div>
      <div className="text-sm">{children}</div>
    </div>
  );
}

function Missing({ text }: { text: string }) {
  return <p className="text-muted-foreground">{text}</p>;
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TrafficCard({ traffic }: { traffic: CloudflareTraffic }) {
  return (
    <Card title="Traffic and errors" source="Cloudflare">
      {traffic.status === "not_connected" ? (
        <Missing text={NOT_CONNECTED} />
      ) : traffic.status === "error" ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <Rows
          rows={[
            [
              "Visitors (today · 7 days)",
              `${formatCount(traffic.today.visitors)} · ${formatCount(traffic.week.visitors)}`,
            ],
            [
              "Page views",
              `${formatCount(traffic.today.pageViews)} · ${formatCount(traffic.week.pageViews)}`,
            ],
            [
              "Requests",
              `${formatCount(traffic.today.requests)} · ${formatCount(traffic.week.requests)}`,
            ],
            [
              "Server errors (24 hours · 7 days)",
              `${formatCount(traffic.today.serverErrors)} · ${formatCount(traffic.week.serverErrors)}`,
            ],
          ]}
        />
      )}
    </Card>
  );
}

export function DatabaseCard({ costs }: { costs: Costs | null }) {
  const line = (metric: string) => costs?.lines.find((l) => l.metric === metric);
  return (
    <Card title="Database" source="Our own database, against the plan limits">
      {!costs ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <Rows
          rows={[
            ["Database size", usageText(line("database_bytes"))],
            ["Photos, videos and ID documents", usageText(line("object_storage_bytes"))],
          ]}
        />
      )}
    </Card>
  );
}

export function EmailCard({ emails }: { emails: Emails | null }) {
  return (
    <Card title="Email" source="Our own send list">
      {!emails ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <Rows
          rows={[
            ["Waiting to send", formatCount(emails.waiting)],
            ["Stuck", formatCount(emails.stuck)],
          ]}
        />
      )}
    </Card>
  );
}

export function CostsCard({ costs }: { costs: Costs | null }) {
  return (
    <Card title="This month's costs" source="Each service against our allowance list">
      {!costs ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <ul className="space-y-2">
          {costs.lines.map((line) => (
            <li key={line.metric}>
              <p>
                <span className="font-medium">{line.provider}</span>: {line.label}
              </p>
              <p className="text-xs text-muted-foreground">
                {line.measurement === "provider_required"
                  ? "Read on the provider's own dashboard"
                  : usageText(line)}
                {" · "}
                {line.overage_note}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The four cards, each read on its own (admins only; the page decides). */
export async function SiteHealth() {
  const { api } = await readFoundationServerSession();
  const [traffic, costs, health] = await Promise.allSettled([
    readCloudflareTraffic(),
    readFoundationStaffCosts(api),
    // The same read as the figures above it on the home.
    readOperationsHealth(),
  ]);
  const costRead = costs.status === "fulfilled" ? costs.value : null;
  return (
    <section className="space-y-3" aria-labelledby="home-site-health">
      <div id="home-site-health">
        <SectionHeading
          title="Website health"
          description="Traffic and errors, the database, email and this month's costs."
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <TrafficCard
          traffic={traffic.status === "fulfilled" ? traffic.value : { status: "error" }}
        />
        <DatabaseCard costs={costRead} />
        <EmailCard emails={health.status === "fulfilled" ? health.value.emails : null} />
        <CostsCard costs={costRead} />
      </div>
    </section>
  );
}

export function SiteHealthSkeleton() {
  return (
    <section className="space-y-3" aria-label="Website health" aria-busy="true">
      <SectionHeading title="Website health" />
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted/40" />
        ))}
      </div>
    </section>
  );
}
