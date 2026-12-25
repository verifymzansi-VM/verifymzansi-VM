"use client";

import { StatusFilterButtons } from "@/components/admin/status-filter-buttons";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FlaggingQueueTable } from "@/components/admin/flagging-queue-table";
import { QueueToolbar, useQueueFilter } from "@/components/admin/queue-toolbar";
import {
  filterReportsByStatus,
  splitReportsByResolution,
  type ReportStatusFilter,
} from "@/lib/utils/reports";
import type { ReportItem } from "@/lib/admin/report-item";

interface ReportsClientProps {
  reports: ReportItem[];
  canEnforceDirectly?: boolean;
}

const STATUS_FILTERS: readonly ReportStatusFilter[] = [
  "all",
  "open",
  "in_progress",
  "resolved",
  "dismissed",
];

export function ReportsClient({ reports, canEnforceDirectly = false }: ReportsClientProps) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<ReportStatusFilter>("all");

  const { visible, toolbarProps } = useQueueFilter(
    filterReportsByStatus(reports, statusFilter),
    (r) => [r.category, r.description, r.target_type].filter(Boolean).join(" "),
    (r) => r.created_at
  );
  const filtered = visible;
  const { open: openReports, resolved: resolvedReports } = splitReportsByResolution(filtered);

  return (
    <div className="space-y-4">
      <StatusFilterButtons
        statuses={STATUS_FILTERS}
        value={statusFilter}
        onChange={setStatusFilter}
        rows={reports}
      />
      <QueueToolbar {...toolbarProps} placeholder="Search by category or text" />

      {/* Open reports with SLA + enforcement */}
      {openReports.length > 0 && (
        <div>
          <h2 className="text-sm font-medium text-muted-foreground mb-2">
            Open reports ({openReports.length})
          </h2>
          <FlaggingQueueTable
            reports={openReports}
            onActionComplete={() => router.refresh()}
            canEnforceDirectly={canEnforceDirectly}
          />
        </div>
      )}

      {/* Resolved/dismissed reports (read-only) */}
      {resolvedReports.length > 0 && (
        <div>
          <h2 className="text-sm font-medium text-muted-foreground mb-2">
            Resolved and dismissed ({resolvedReports.length})
          </h2>
          <FlaggingQueueTable
            reports={resolvedReports}
            onActionComplete={() => router.refresh()}
            readOnly
          />
        </div>
      )}

      {filtered.length === 0 && (
        <p className="text-center py-6 text-muted-foreground">No reports match this filter.</p>
      )}
    </div>
  );
}
