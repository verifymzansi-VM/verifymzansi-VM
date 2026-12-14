import { summarizeVerification } from "@/lib/account/verification-summary";
import type { DashboardSidebarBadges } from "@/components/dashboard/dashboard-sidebar";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { readFoundationServerUser } from "@/lib/foundation/server-session";
import { readRestoredOwnerDashboardSnapshot } from "@/lib/foundation/owner-dashboard-server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let initialBadges: DashboardSidebarBadges = {};

  try {
    const user = await readFoundationServerUser();
    if (user) {
      const { snapshot, verificationSteps } = await readRestoredOwnerDashboardSnapshot(user.id);
      const verificationSummary = summarizeVerification(
        snapshot.verification.verified ? "verified" : null,
        verificationSteps
      );
      initialBadges = {
        unreadLeads: snapshot.unread_leads,
        unreadNotifications: snapshot.unread_notifications,
        rejectedListings: snapshot.counts.rejected_listings,
        pendingModeration: snapshot.counts.pending_listings,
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
