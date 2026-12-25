import { notFound, redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/require-staff";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readStaffModerationQueue } from "@/lib/foundation/staff-moderation-queue";
import { FoundationStaffReadError } from "@/lib/foundation/staff-read";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { visitorPreview } from "./visitor-preview";
import type { ModerationItem } from "@/components/admin/moderation/moderation-preview-panel";

/**
 * Finding 271: a claimed post exactly as visitors will see it, for the staff
 * member who holds its claim. It reads the claimed review data the queue
 * already gives (no new command); without the caller's own live claim there
 * is nothing to show. Contact buttons and view counting are off.
 */
export const metadata = {
  title: "Visitor preview — Admin",
  robots: { index: false, follow: false },
};

export default async function ModerationVisitorPreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { user } = await requireStaff("queue:view");
  const { id } = await params;
  const current = await readFoundationServerSession();
  if (current.user.id !== user.id) notFound();
  let items: ModerationItem[];
  try {
    items = (await readStaffModerationQueue(current.api, user.id)).allItems;
  } catch (error) {
    if (error instanceof FoundationStaffReadError && error.status === 403)
      redirect(staffVerifyHref("/staff/two-step", `/admin/moderation/preview/${id}`));
    throw error;
  }
  // Only a post the caller holds carries its review data (`foundation`).
  const item = items.find((candidate) => candidate.id === id && candidate.foundation);
  if (!item) notFound();
  return (
    <div className="space-y-4">
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
        Staff preview: this is how visitors will see the post once it is approved. Contact buttons
        are off.
      </p>
      {visitorPreview(item)}
    </div>
  );
}
