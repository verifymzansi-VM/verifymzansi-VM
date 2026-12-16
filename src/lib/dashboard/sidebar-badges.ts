import "server-only";
import { summarizeVerification } from "@/lib/account/verification-summary";
import type { DashboardSidebarBadges } from "@/components/dashboard/dashboard-sidebar";
import { readFoundationServerUser } from "@/lib/foundation/server-session";
import { readRestoredOwnerDashboardSnapshot } from "@/lib/foundation/owner-dashboard-server";

/**
 * The dashboard sidebar's counts (unread leads and notifications, posts to fix
 * or in review, verification progress). Empty when they cannot be read: the
 * sidebar works without them.
 */
export async function readDashboardSidebarBadges(): Promise<DashboardSidebarBadges> {
  try {
    const user = await readFoundationServerUser();
    if (!user) return {};
    const { snapshot, verificationSteps } = await readRestoredOwnerDashboardSnapshot(user.id);
    const verificationSummary = summarizeVerification(
      snapshot.verification.verified ? "verified" : null,
      verificationSteps
    );
    return {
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
  } catch {
    return {};
  }
}
