"use client";

import { BrandShield as Shield } from "@/components/shared/brand-shield";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KycQueueClient } from "@/app/admin/verification/kyc-queue-client";
import { ModerationQueueClient } from "./moderation/moderation-queue-client";
import type { ModerationItem } from "./moderation/moderation-preview-panel";
import { FlaggingQueueTable } from "./flagging-queue-table";
import { NoQueueMatch, QueueToolbar, useQueueFilter } from "./queue-toolbar";
import { AreaOverviewStats } from "./area-overview-stats";
import { ActivityFeed } from "./activity-feed";
import { LivePostsBrowser } from "./live-posts-browser";
import { VerificationAlertBanner } from "./verification-alert-banner";
import { FileCheck, Flag, BarChart3, Clock, AlertCircle, Newspaper } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useRouter } from "next/navigation";
import type { PendingVerificationGroup } from "@/lib/utils/admin-queries";
import type { ReportItem } from "@/lib/admin/report-item";
import { actionTodayLabel } from "@/lib/admin/action-labels";
import type { MarketplaceArea } from "@/types/enums";

interface AreaAdminTabsProps {
  /** Governors and admins may hide content and apply emergency containment. */
  canEnforceDirectly?: boolean;
  area: MarketplaceArea;
  areaLabel: string;
  pendingVerifications: PendingVerificationGroup[];
  pendingContent: ModerationItem[];
  reports: ReportItem[];
  activityEntries: Array<{
    id: string;
    actor_id: string | null;
    actor_name?: string | null;
    title?: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    metadata: Record<string, unknown>;
    created_at: string;
  }>;
  overviewStats: {
    pendingVerificationCount: number;
    pendingFlagCount: number;
    highSeverityOverdue: number;
    pendingContentCount: number;
    actionsToday: Record<string, number>;
  };
}

export function AreaAdminTabs({
  area,
  areaLabel,
  pendingVerifications,
  pendingContent,
  reports,
  activityEntries,
  overviewStats,
  canEnforceDirectly = false,
}: AreaAdminTabsProps) {
  const router = useRouter();

  function handleRefresh() {
    router.refresh();
  }

  const reportFilter = useQueueFilter(
    reports,
    (r) => [r.category, r.description, r.target_type].filter(Boolean).join(" "),
    (r) => r.created_at
  );
  const totalActionsToday = Object.values(overviewStats.actionsToday).reduce((a, b) => a + b, 0);

  return (
    <Tabs defaultValue="overview" className="space-y-6">
      <TabsList>
        <TabsTrigger value="overview" className="gap-1.5">
          <BarChart3 className="h-4 w-4" />
          Overview
        </TabsTrigger>
        <TabsTrigger value="verification" className="gap-1.5">
          <FileCheck className="h-4 w-4" />
          Verification
          {(overviewStats.pendingVerificationCount > 0 ||
            overviewStats.pendingContentCount > 0) && (
            <span className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
              {overviewStats.pendingVerificationCount + overviewStats.pendingContentCount}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="flagging" className="gap-1.5">
          <Flag className="h-4 w-4" />
          Flagging
          {overviewStats.pendingFlagCount > 0 && (
            <span className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
              {overviewStats.pendingFlagCount}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="live" className="gap-1.5">
          <Newspaper className="h-4 w-4" />
          Live posts
        </TabsTrigger>
      </TabsList>

      {/* Overview Tab */}
      <TabsContent value="overview" className="space-y-6">
        {overviewStats.pendingVerificationCount > 0 && (
          <VerificationAlertBanner pendingCount={overviewStats.pendingVerificationCount} />
        )}

        <AreaOverviewStats
          stats={[
            {
              icon: FileCheck,
              label: "Pending Verification",
              value: overviewStats.pendingVerificationCount,
            },
            {
              icon: Flag,
              label: "Pending Flags",
              value: overviewStats.pendingFlagCount,
            },
            {
              icon: AlertCircle,
              // Finding 274: high-severity reports open past their 4-hour target.
              label: "Urgent reports over 4 hours",
              value: overviewStats.highSeverityOverdue,
              href: "/admin/reports",
            },
            {
              icon: Clock,
              label: "Pending Content",
              value: overviewStats.pendingContentCount,
            },
            {
              icon: Shield,
              label: "Actions Today",
              value: totalActionsToday,
            },
          ]}
        />

        {/* Actions Today Breakdown */}
        {totalActionsToday > 0 && (
          <Card>
            <CardContent className="pt-6">
              <h3 className="text-sm font-semibold mb-3">Actions Today Breakdown</h3>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {Object.entries(overviewStats.actionsToday).map(([action, count]) => (
                  <div key={action} className="text-center p-2 rounded-md bg-muted">
                    <p className="text-lg font-bold">{count}</p>
                    <p className="text-xs text-muted-foreground">{actionTodayLabel(action)}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Recent Activity */}
        <Card>
          <CardContent className="pt-6">
            <h3 className="text-sm font-semibold mb-4">Recent Activity — {areaLabel}</h3>
            <ActivityFeed
              entries={activityEntries}
              emptyMessage={`No recent activity for ${areaLabel}.`}
            />
          </CardContent>
        </Card>
      </TabsContent>

      {/* Verification Tab */}
      <TabsContent value="verification" className="space-y-6">
        {/* KYC Queue — Global (D-021) */}
        <div>
          <h3 className="text-sm font-semibold mb-4">
            Account KYC Queue{" "}
            <span className="text-xs text-muted-foreground font-normal">(Global — all areas)</span>
          </h3>
          <KycQueueClient initialGroups={pendingVerifications} />
        </div>

        {/* Content Publish Queue — Area-scoped */}
        <div>
          <h3 className="text-sm font-semibold mb-4">
            Content Publish Queue{" "}
            <span className="text-xs text-muted-foreground font-normal">({areaLabel} only)</span>
          </h3>
          <ModerationQueueClient items={pendingContent} />
        </div>
      </TabsContent>

      {/* Flagging Tab */}
      <TabsContent value="flagging" className="space-y-3">
        {reports.length > 0 && (
          <QueueToolbar {...reportFilter.toolbarProps} placeholder="Search by category or text" />
        )}
        {reportFilter.filtering && reportFilter.visible.length === 0 ? (
          <NoQueueMatch />
        ) : (
          <FlaggingQueueTable
            reports={reportFilter.visible}
            onActionComplete={handleRefresh}
            canEnforceDirectly={canEnforceDirectly}
          />
        )}
      </TabsContent>

      {/* Live posts: read when the tab is opened */}
      <TabsContent value="live">
        <LivePostsBrowser area={area} canTakeDown={canEnforceDirectly} />
      </TabsContent>
    </Tabs>
  );
}
