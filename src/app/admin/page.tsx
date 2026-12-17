import { Suspense } from "react";
import { redirect } from "next/navigation";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { requireStaff } from "@/lib/auth/require-staff";
import { roleHasCapability } from "@/lib/auth/admin-access";
import { HOME_TITLES } from "@/lib/admin/nav";
import { getStaffDashboard } from "@/lib/services/staff-dashboard";
import {
  DashboardUnavailable,
  formatCount,
  QueueOverview,
  SectionHeading,
  StatCard,
} from "@/components/admin/home/home-cards";
import { MyShiftPanel } from "@/components/admin/home/my-shift-panel";
import {
  DecisionsPanel,
  OversightPanel,
  PlatformPanel,
  TeamPanel,
} from "@/components/admin/home/decision-panels";
import { SiteHealth, SiteHealthSkeleton } from "@/components/admin/home/site-health";
import { attentionItems } from "@/components/admin/home/attention";
import { HomeBanner } from "@/components/admin/home/home-banner";

export const metadata = {
  title: "Admin",
  description: "Your VerifyMzansi staff home: the work waiting for you.",
};

const DESCRIPTIONS = {
  moderator: "Claim work, keep it moving, and hand anything serious up for a decision.",
  governance_controller:
    "Escalations, appeals, restrictions and data requests that need your decision.",
  admin: "Platform health, the team, and everything waiting for a decision.",
} as const;

/** True when a summary section the viewer should see could not be read. */
function hasUnreadSection(dashboard: NonNullable<Awaited<ReturnType<typeof getStaffDashboard>>>) {
  const sections = (
    ["shift", "decisions", "restrictions", "dsar", "platform", "retention"] as const
  ).some((key) => key in dashboard && dashboard[key] === null);
  // The decisions card is filled in parts: a failed appeals or staff-roles read
  // leaves its own figure out (shown as "Unavailable"), so count it as missing.
  const { decisions } = dashboard;
  const parts = Boolean(
    decisions &&
    (decisions.appeals_open === undefined || decisions.role_changes_pending === undefined)
  );
  return sections || parts;
}

export default async function AdminHomePage() {
  const { user, role } = await requireStaff();
  const dashboard = await getStaffDashboard(user.id);
  // A reader whose authenticator code is too old is sent to confirm it, like the area pages.
  if (dashboard?.needs_reverify) redirect(staffVerifyHref("/staff/two-step?confirm=1", "/admin"));
  const hasSideColumn = role === "admin" || (dashboard !== null && "oversight" in dashboard);
  const name = user.user_metadata?.display_name ?? user.user_metadata?.full_name;
  const firstName = typeof name === "string" && name.trim() ? name.trim().split(/\s+/)[0] : null;

  return (
    <div className="space-y-8">
      <HomeBanner
        title={HOME_TITLES[role]}
        description={DESCRIPTIONS[role]}
        firstName={firstName}
        items={dashboard ? attentionItems(dashboard, role) : null}
        incomplete={dashboard ? hasUnreadSection(dashboard) : false}
      />

      {!dashboard ? (
        <DashboardUnavailable />
      ) : (
        <>
          {"shift" in dashboard && (
            <section className="space-y-3" aria-labelledby="home-shift">
              <div id="home-shift" className="flex flex-wrap items-end justify-between gap-2">
                <SectionHeading
                  title="Your items"
                  description="Only you can decide items you hold. Release what you cannot finish."
                />
                {dashboard.shift && (
                  <p className="text-sm text-muted-foreground">
                    {formatCount(dashboard.shift.actions_today)}{" "}
                    {dashboard.shift.actions_today === 1 ? "action" : "actions"} today
                    {dashboard.shift.escalations_open > 0 &&
                      ` · ${formatCount(dashboard.shift.escalations_open)} of your escalations waiting`}
                  </p>
                )}
              </div>
              {dashboard.shift ? (
                <MyShiftPanel
                  claims={dashboard.shift.claims}
                  canClaim={roleHasCapability(role, "queue:claim")}
                  waiting={{
                    reports:
                      dashboard.queues.reports &&
                      Math.max(0, dashboard.queues.reports.open - dashboard.queues.reports.claimed),
                    kyc:
                      dashboard.queues.kyc &&
                      Math.max(0, dashboard.queues.kyc.pending - dashboard.queues.kyc.claimed),
                    content:
                      dashboard.queues.content &&
                      Math.max(
                        0,
                        dashboard.queues.content.pending - dashboard.queues.content.claimed
                      ),
                    business_kyc:
                      dashboard.queues.business_kyc &&
                      Math.max(
                        0,
                        dashboard.queues.business_kyc.pending -
                          dashboard.queues.business_kyc.claimed
                      ),
                  }}
                />
              ) : (
                <StatCard label="Your items" value={null} />
              )}
            </section>
          )}

          {/* Work on the left; platform health (or oversight, for governors) beside it on wide screens. */}
          <div className={hasSideColumn ? "grid gap-8 xl:grid-cols-3 xl:gap-6" : undefined}>
            <div className="min-w-0 space-y-8 xl:col-span-2">
              <section className="space-y-3" aria-labelledby="home-queues">
                <div id="home-queues">
                  <SectionHeading
                    title="Queues"
                    description={
                      role === "moderator"
                        ? "When you claim, the most urgent items come first."
                        : "What moderators are working through."
                    }
                  />
                </div>
                <QueueOverview queues={dashboard.queues} />
              </section>

              {"decisions" in dashboard && (
                <DecisionsPanel
                  decisions={dashboard.decisions}
                  restrictions={dashboard.restrictions}
                  dsar={dashboard.dsar}
                />
              )}
            </div>

            {hasSideColumn && (
              <div className="grid content-start gap-6">
                {role === "admin" ? (
                  <PlatformPanel
                    platform={dashboard.platform}
                    retention={dashboard.retention}
                    breachedReports={dashboard.queues.reports?.breached}
                  />
                ) : (
                  "oversight" in dashboard && <OversightPanel oversight={dashboard.oversight} />
                )}
              </div>
            )}
          </div>

          {/* Team and quality figures get their own row, keeping the columns above level. */}
          {role === "admin" && (
            <div className="grid gap-6 md:grid-cols-2">
              <TeamPanel
                platform={dashboard.platform}
                roleChanges={dashboard.decisions?.role_changes_pending}
              />
              {"oversight" in dashboard && <OversightPanel oversight={dashboard.oversight} />}
            </div>
          )}

          {role === "admin" && (
            <Suspense fallback={<SiteHealthSkeleton />}>
              <SiteHealth />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}
