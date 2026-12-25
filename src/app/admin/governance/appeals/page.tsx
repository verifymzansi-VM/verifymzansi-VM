import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Scale } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { readOpenAppeals } from "@/lib/foundation/staff-waiting-reads";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { createLogger } from "@/lib/utils/logger";
import { formatSaLongDate } from "@/lib/utils/format";
import { governanceLabel } from "../labels";

export const metadata = {
  title: "Appeals — Admin",
  description: "Review and decide on submitted appeals.",
};

type AppealRow = Awaited<ReturnType<typeof readOpenAppeals>>["items"][number];

function Header({ total }: { total?: number }) {
  return (
    <PageHeader
      title="Appeals"
      description="Review appeals against finalised decisions."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Appeals" }]}
    >
      {total !== undefined && <Badge variant="outline">{total} pending</Badge>}
    </PageHeader>
  );
}

export default async function GovernanceAppealsPage() {
  const { user } = await requireStaff("appeal:decide");

  // Status as text: the list also handles the older "under_review" status.
  let data: { items: Array<Omit<AppealRow, "status"> & { status: string }>; total: number };
  try {
    data = await readOpenAppeals(user.id);
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.mfaRequired)
      redirect(staffVerifyHref("/staff/two-step?confirm=1", "/admin/governance/appeals"));
    createLogger("GovernanceAppeals").error("Appeals read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">
          Appeals could not be loaded. Refresh to try again. This does not mean there are no
          appeals.
        </p>
      </div>
    );
  }
  const { items: appeals, total } = data;

  return (
    <div className="space-y-6">
      <Header total={total} />

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Appeals queue</CardTitle>
        </CardHeader>
        <CardContent>
          {appeals.length === 0 ? (
            <p className="text-muted-foreground text-sm py-8 text-center">
              No appeals awaiting review.
            </p>
          ) : (
            <div className="space-y-2">
              {appeals.map((appeal) => (
                <Link
                  key={appeal.id}
                  href={`/admin/governance/appeals/${appeal.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border p-4 hover:bg-muted/50 transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Scale className="h-4 w-4 shrink-0 text-purple-500" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium">Appeal #{appeal.id.slice(0, 8)}</p>
                      <p className="text-xs text-muted-foreground">
                        Submitted {formatSaLongDate(appeal.created_at)}
                      </p>
                      <p className="text-xs text-muted-foreground line-clamp-1">{appeal.reason}</p>
                    </div>
                  </div>
                  <Badge variant={appeal.status === "under_review" ? "secondary" : "outline"}>
                    {governanceLabel(appeal.status)}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
          {total > appeals.length && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing the oldest {appeals.length} of {total}. Newer ones appear as these are
              decided.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
