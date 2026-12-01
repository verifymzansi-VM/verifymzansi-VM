"use client";

import { useRouter } from "next/navigation";
import { KycQueueTable } from "@/components/admin/kyc-queue-table";
import { NoQueueMatch, QueueToolbar, useQueueFilter } from "@/components/admin/queue-toolbar";
import type { PendingVerificationGroup } from "@/lib/utils/admin-queries";

export function KycQueueClient({
  initialGroups,
  evidenceDeskEnabled = false,
}: {
  initialGroups: PendingVerificationGroup[];
  evidenceDeskEnabled?: boolean;
}) {
  const router = useRouter();
  const { visible, filtering, toolbarProps } = useQueueFilter(
    initialGroups,
    (group) => group.account_display_name,
    (group) => group.latest_created_at
  );

  return (
    <div className="space-y-3">
      {initialGroups.length > 0 && <QueueToolbar {...toolbarProps} placeholder="Search by name" />}
      {filtering && visible.length === 0 ? (
        <NoQueueMatch />
      ) : (
        <KycQueueTable
          groups={visible}
          onDecisionComplete={() => router.refresh()}
          evidenceDeskEnabled={evidenceDeskEnabled}
        />
      )}
    </div>
  );
}
