import { summarizeVerification } from "@/lib/account/verification-summary";
import type { DashboardSidebarBadges } from "@/components/dashboard/dashboard-sidebar";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { readFoundationServerUser } from "@/lib/foundation/server-session";
import { readRestoredOwnerDashboard } from "@/lib/foundation/owner-dashboard-server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let initialBadges: DashboardSidebarBadges = {};

  try {
    const user = await readFoundationServerUser();
    if (user) {
      const dashboard = await readRestoredOwnerDashboard(user.id);
      const verificationSummary = summarizeVerification(
        dashboard.snapshot.verification.verified ? "verified" : null,
        dashboard.verificationSteps
      );
      initialBadges = {
        unreadNotifications: dashboard.snapshot.unread_notifications,
        rejectedListings: dashboard.snapshot.counts.rejected_listings,
        pendingModeration: dashboard.snapshot.counts.pending_listings,
        incompleteVerification:
          verificationSummary.accountVerificationStatus === "incomplete" ||
          verificationSummary.accountVerificationStatus === "rejected",
        pendingReview: verificationSummary.accountVerificationStatus === "pending_review",
        verificationProgress: {
          approved: verificationSummary.approvedStepCount,
          submitted: verificationSummary.submittedStepCount,
          total: 4,
        },
      };
    }
  } catch {
    // Non-critical — sidebar works fine without badges
  }

  return <DashboardShell initialBadges={initialBadges}>{children}</DashboardShell>;
}
