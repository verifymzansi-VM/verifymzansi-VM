import { requireStaff } from "@/lib/auth/require-staff";
import { getPendingDecisions } from "@/lib/services/decision-ledger";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Gavel, AlertTriangle, Clock, Scale } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { createLogger } from "@/lib/utils/logger";
import { formatSaLongDate } from "@/lib/utils/format";
import { governanceLabel } from "../labels";

export const metadata = {
  title: "Escalations — Admin",
  description: "Review escalated decisions requiring governance approval.",
};

const LIST_SIZE = 50;

function Header({ count }: { count?: string }) {
  return (
    <PageHeader
      title="Escalations"
      description="Decisions escalated from moderators requiring governance approval."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Escalations" }]}
    >
      {count && <Badge variant="outline">{count} pending</Badge>}
    </PageHeader>
  );
}

export default async function GovernanceEscalationsPage() {
  await requireStaff("decision:approve");

  let pendingDecisions: Awaited<ReturnType<typeof getPendingDecisions>>;
  try {
    pendingDecisions = await getPendingDecisions(LIST_SIZE);
  } catch (error) {
    unstable_rethrow(error);
    createLogger("GovernanceEscalations").error("Escalations read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">
          Escalations could not be loaded. Refresh to try again. This does not mean nothing is
          waiting.
        </p>
      </div>
    );
  }
  // The read returns at most LIST_SIZE and no total, so a full list may have more.
  const full = pendingDecisions.length >= LIST_SIZE;

  const escalated = pendingDecisions.filter((d) => d.status === "escalated");
  const pendingApproval = pendingDecisions.filter((d) => d.status === "pending_approval");

  return (
    <div className="space-y-6">
      <Header count={`${pendingDecisions.length}${full ? "+" : ""}`} />

      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Pending approval</CardTitle>
            <Gavel className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{pendingApproval.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Escalated</CardTitle>
            <AlertTriangle className="h-4 w-4 text-meaning-warn" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{escalated.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {full ? "Listed" : "Total in queue"}
            </CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{pendingDecisions.length}</div>
          </CardContent>
        </Card>
      </div>

      {/* Decision queue */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Decision queue</CardTitle>
        </CardHeader>
        <CardContent>
          {pendingDecisions.length === 0 ? (
            <p className="text-muted-foreground text-sm py-8 text-center">
              No decisions awaiting approval.
            </p>
          ) : (
            <div className="space-y-2">
              {pendingDecisions.map((decision) => (
                <Link
                  key={decision.id}
                  href={`/admin/governance/escalations/${decision.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border p-4 hover:bg-muted/50 transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {decision.status === "escalated" ? (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-meaning-warn" />
                    ) : (
                      <Scale className="h-4 w-4 shrink-0 text-blue-500" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {governanceLabel(decision.action_category)} ·{" "}
                        {governanceLabel(decision.case_type)}
                      </p>
                      <p className="break-all text-xs text-muted-foreground">
                        Case: {decision.case_id} · {formatSaLongDate(decision.created_at)}
                      </p>
                    </div>
                  </div>
                  <Badge variant={decision.status === "escalated" ? "destructive" : "secondary"}>
                    {governanceLabel(decision.status)}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
          {full && (
            <p className="mt-3 text-xs text-muted-foreground">
              Only the first {LIST_SIZE} are listed and counted here, newest first. Older ones
              appear as these are decided.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
