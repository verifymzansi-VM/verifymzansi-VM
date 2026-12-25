import { getTrustPublicConfig } from "@/lib/trust-public-config";
import { formatAppointment } from "@/lib/business-verification/seen";
import {
  VisitCoverage,
  ViewingLines,
} from "@/components/admin/business-verification/visit-coverage";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  ChevronRight,
  CircleAlert,
  Clock,
  Eye,
  UserCheck,
} from "lucide-react";

import { ClaimBadge, QueueClaimBar, QueueClaimsProvider } from "@/components/admin/queue-claims";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { roleHasCapability } from "@/lib/auth/admin-access";
import { requireStaff } from "@/lib/auth/require-staff";
import { QUEUE_TABS, type QueueTab } from "@/lib/business-verification/admin-queries";
import { countMyClaims, getClaimsForItems } from "@/lib/services/queue-claims";
import { cn } from "@/lib/utils";
import { createLogger } from "@/lib/utils/logger";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { FilteredQueue } from "@/components/admin/queue-toolbar";
import { readStaffSeenQueue } from "@/lib/foundation/business-seen";

export const metadata = {
  title: "Verify businesses — Admin",
  description: "Review CIPC documents, company representatives and business visits.",
};

const SLA_HOURS = 24;

/** "needs_info" -> "Needs info". */
function statusLabel(status: string) {
  const words = status.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function waited(iso: string) {
  const hours = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000);
  return {
    hours,
    label: hours < 1 ? "just now" : hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`,
  };
}

export default async function AdminBusinessVerificationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { user, role } = await requireStaff("queue:view");
  const requested = (await searchParams).tab;
  const tab: QueueTab = QUEUE_TABS.some((t) => t.key === requested)
    ? (requested as QueueTab)
    : "review";

  let data: Awaited<ReturnType<typeof readStaffSeenQueue>>;
  let myClaims = 0;
  try {
    const { api } = await readFoundationServerSession();
    [data, myClaims] = await Promise.all([
      readStaffSeenQueue(api, user.id, tab),
      countMyClaims(user.id, "business_kyc"),
    ]);
  } catch (error) {
    createLogger("AdminBusinessVerificationPage").error("Queue read failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return (
      <div className="space-y-6">
        <PageHeader
          title="Verify businesses"
          breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Verify businesses" }]}
        />
        <p role="alert" className="rounded-xl border p-4 text-sm">
          The business verification queue could not be loaded. Refresh to try again. This does not
          mean the queue is empty.
        </p>
      </div>
    );
  }
  if (tab === "visits") {
    const priority = (r: (typeof data.rows)[number]) =>
      r.assignedToMe && r.stage === "booked"
        ? 0
        : r.stage === "review"
          ? 1
          : r.stage === "requested"
            ? 2
            : 3;
    data.rows.sort(
      (a, b) =>
        priority(a) - priority(b) ||
        Date.parse(a.appointment ?? a.createdAt) - Date.parse(b.appointment ?? b.createdAt)
    );
  }
  const claims = await getClaimsForItems(
    user.id,
    data.rows.map((r) => ({ type: "business_verification" as const, id: r.id }))
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Verify businesses"
        description={
          tab === "visits"
            ? "Open a booking to confirm the time, make the call or review the report."
            : "Claim cases to review them. The longest waiting come first."
        }
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Verify businesses" }]}
      />

      {tab !== "visits" && (
        <QueueClaimBar
          queue="business_kyc"
          myClaims={myClaims}
          canClaim={roleHasCapability(role, "queue:claim")}
        />
      )}

      <nav aria-label="Queue sections" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex w-max gap-1 rounded-2xl bg-muted p-1">
          {QUEUE_TABS.map((t) => {
            const count = data.counts[t.key];
            return (
              <li key={t.key}>
                <Link
                  href={`/admin/business-verification?tab=${t.key}`}
                  aria-current={t.key === tab ? "page" : undefined}
                  className={cn(
                    "inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-sm",
                    t.key === tab
                      ? "bg-background font-semibold shadow-sm"
                      : "text-muted-foreground"
                  )}
                >
                  {t.label}
                  {count ? <Badge variant="outline">{count}</Badge> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {tab === "visits" && data.lines && roleHasCapability(role, "decision:approve") && (
        <ViewingLines
          lines={data.lines}
          initialNumber={getTrustPublicConfig().informationOfficerWhatsapp}
        />
      )}
      {tab === "visits" && data.cities && roleHasCapability(role, "decision:approve") && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Manage visit areas</summary>
          <VisitCoverage cities={data.cities} />
        </details>
      )}

      <QueueClaimsProvider
        claims={claims}
        mustClaim={role === "moderator"}
        canFree={roleHasCapability(role, "decision:approve")}
      >
        {data.rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nothing here right now.
          </p>
        ) : (
          <FilteredQueue
            placeholder="Search by business or owner name"
            rows={data.rows.map((r) => {
              const wait = waited(r.createdAt);
              const Icon =
                r.kind === "seen" ? Eye : r.route === "representative" ? UserCheck : Building2;
              return {
                key: r.id,
                text: [r.businessName, r.ownerName, r.registrationNumber].filter(Boolean).join(" "),
                createdAt: r.createdAt,
                node: (
                  <div className="flex flex-wrap items-center gap-3 p-4">
                    <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-link" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/admin/business-verification/${r.id}`}
                        className="font-semibold underline-offset-2 hover:underline"
                      >
                        {r.businessName}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        {r.ownerName}
                        {r.registrationNumber ? ` · ${r.registrationNumber}` : ""}
                        {r.kind === "cipc_link" ? " · linked profile" : ""}
                      </p>
                      {r.stage && tab !== "decided" && (
                        <p className="mt-1 text-sm font-medium text-link">
                          {r.method === "video" ? "Video" : "Visit"} ·{" "}
                          {
                            {
                              requested: "Confirm time",
                              booked: r.assignedToMe ? "Your booking" : "Booked",
                              proposed: "Waiting on owner",
                              review: "Review report",
                            }[r.stage]
                          }
                          {r.appointment && r.stage !== "review"
                            ? " · " + formatAppointment(r.appointment)
                            : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      {r.red > 0 && (
                        <span className="inline-flex items-center gap-1 text-destructive">
                          <CircleAlert aria-hidden="true" className="h-4 w-4" />
                          {r.red}
                          <span className="sr-only">items need attention</span>
                        </span>
                      )}
                      {r.amber > 0 && (
                        <span className="inline-flex items-center gap-1 text-meaning-warn">
                          <AlertTriangle aria-hidden="true" className="h-4 w-4" />
                          {r.amber}
                          <span className="sr-only">items to check</span>
                        </span>
                      )}
                      {tab === "visits" ? null : tab !== "decided" ? (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1",
                            wait.hours >= SLA_HOURS
                              ? "font-semibold text-destructive"
                              : "text-muted-foreground"
                          )}
                          title={`Target: ${SLA_HOURS} hours`}
                        >
                          <Clock aria-hidden="true" className="h-4 w-4" />
                          {wait.label}
                        </span>
                      ) : (
                        <Badge variant="outline">{statusLabel(r.status)}</Badge>
                      )}
                      <ClaimBadge type="business_verification" id={r.id} />
                      <ChevronRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>
                ),
              };
            })}
          />
        )}
      </QueueClaimsProvider>
    </div>
  );
}
