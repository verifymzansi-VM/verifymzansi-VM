import { requireStaff } from "@/lib/auth/require-staff";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readStaffModerationQueue } from "@/lib/foundation/staff-moderation-queue";
import { FoundationStaffReadError } from "@/lib/foundation/staff-read";
import {
  FoundationVerificationReadinessError,
  readFoundationVerificationReadiness,
} from "@/lib/foundation/verification-readiness";
import { createLogger } from "@/lib/utils/logger";
import Link from "next/link";
import { redirect } from "next/navigation";
import { roleHasCapability } from "@/lib/auth/admin-access";
import { QueueClaimBar, QueueClaimsProvider } from "@/components/admin/queue-claims";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { ModerationQueueClient } from "@/components/admin/moderation/moderation-queue-client";

export const metadata = {
  title: "Posts to review — Admin",
  description: "Review and moderate flagged content, listings, and user reports.",
};

const SHOWN_PER_TYPE = 50;
const log = createLogger("AdminModerationPage");

/**
 * The database hides every post from staff without an accepted ID check of
 * their own, so their queue is empty while posts wait. An empty queue asks
 * whether that is why. This only explains the empty page; a failed read leaves
 * the usual empty message.
 */
async function needsOwnIdCheck(
  api: Parameters<typeof readFoundationVerificationReadiness>[0]
): Promise<boolean> {
  try {
    return !(await readFoundationVerificationReadiness(api)).verification_ready;
  } catch (error) {
    log.warn("Own ID check status unavailable", {
      reason:
        error instanceof FoundationVerificationReadinessError ? error.reason : "request_failed",
    });
    return false;
  }
}

export default async function AdminModerationPage() {
  const { user, role } = await requireStaff("queue:view");
  const result = await (async () => {
    const current = await readFoundationServerSession();
    if (current.user.id !== user.id) throw new FoundationStaffReadError(503);
    try {
      const queue = await readStaffModerationQueue(current.api, user.id);
      return {
        ...queue,
        ownIdCheckNeeded: queue.totalWaiting === 0 && (await needsOwnIdCheck(current.api)),
      };
    } catch (error) {
      if (error instanceof FoundationStaffReadError && error.status === 403)
        redirect(staffVerifyHref("/staff/two-step", "/admin/moderation"));
      throw error;
    }
  })();
  const { allItems, totalWaiting, claims, myClaims, failedAreas, ownIdCheckNeeded } = result;
  const shownCount = allItems.length;

  return (
    <div className="min-w-0 w-full max-w-full space-y-6 overflow-x-hidden">
      <PageHeader
        title="Posts to review"
        description="Review and approve pending content."
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Posts to review" }]}
      >
        {!ownIdCheckNeeded && (
          <Badge variant="outline" className="gap-1">
            {totalWaiting} pending
          </Badge>
        )}
      </PageHeader>

      {failedAreas.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          Some moderation items could not be loaded for: {failedAreas.join(", ")}.
        </div>
      )}

      {totalWaiting > shownCount && (
        <p className="text-sm text-muted-foreground">
          Showing {shownCount} of {totalWaiting} waiting items: the oldest {SHOWN_PER_TYPE} of each
          kind, plus any you hold. Claiming always takes the oldest first, including those not
          shown.
        </p>
      )}

      <QueueClaimBar
        queue="content"
        myClaims={myClaims}
        canClaim={!ownIdCheckNeeded && roleHasCapability(role, "queue:claim")}
      />

      {ownIdCheckNeeded && (
        <section
          aria-labelledby="own-id-check-heading"
          className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <h2 id="own-id-check-heading" className="font-semibold">
            Finish your own ID check to review posts
          </h2>
          <p>
            Only staff whose own ID check has been accepted can review posts. Any posts waiting for
            review are hidden from you until then.
          </p>
          <Link
            href="/verification"
            prefetch={false}
            className="inline-block font-medium underline"
          >
            Go to my ID check
          </Link>
        </section>
      )}

      <QueueClaimsProvider
        claims={claims}
        mustClaim={role === "moderator"}
        canFree={roleHasCapability(role, "decision:approve")}
      >
        {!ownIdCheckNeeded && <ModerationQueueClient items={allItems} />}
      </QueueClaimsProvider>
    </div>
  );
}
