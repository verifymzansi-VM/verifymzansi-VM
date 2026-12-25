import { requireStaff } from "@/lib/auth/require-staff";
import { notFound } from "next/navigation";
import { readGovernanceRecord } from "@/lib/services/governance-record";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clock, FileText, User } from "lucide-react";
import { DecisionActionButtons } from "./decision-action-buttons";
import { formatDateTime } from "@/lib/utils/format";
import { governanceLabel, shortId, timelineLines } from "../../labels";

export const metadata = {
  title: "Decision detail — Governance",
};

interface Props {
  params: Promise<{ id: string }>;
}

export default async function DecisionDetailPage({ params }: Props) {
  const { id } = await params;

  const { user, role } = await requireStaff("decision:approve");

  const { decision, timelineEvents } = await readGovernanceRecord(id);
  if (!decision) notFound();

  const statusColor = (s: string) => {
    switch (s) {
      case "approved":
        return "default" as const;
      case "rejected":
        return "destructive" as const;
      case "pending_approval":
        return "secondary" as const;
      case "escalated":
        return "outline" as const;
      default:
        return "outline" as const;
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Decision: ${governanceLabel(decision.action_category)}`}
        description={`Record ${decision.id.slice(0, 8)}…`}
        breadcrumbs={[
          { label: "Admin", href: "/admin" },
          { label: "Escalations", href: "/admin/governance/escalations" },
          { label: "Detail" },
        ]}
      />

      {/* Decision Summary */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            Decision summary
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-sm text-muted-foreground">Status</p>
              <Badge variant={statusColor(decision.status)}>
                {governanceLabel(decision.status)}
              </Badge>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Category</p>
              <p className="font-medium">{governanceLabel(decision.action_category)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Case</p>
              <p className="break-all font-mono text-sm">
                {governanceLabel(decision.case_type)}: {decision.case_id}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Recommender</p>
              <p className="font-mono text-sm">{shortId(decision.recommender_id, 12)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Created</p>
              <p className="text-sm">{formatDateTime(decision.created_at)}</p>
            </div>
          </div>

          {/* Recommendation */}
          <div className="rounded-lg border p-4 bg-muted/30">
            <div className="flex items-center gap-2 mb-2">
              <User className="h-4 w-4" />
              <p className="font-medium text-sm">Recommendation</p>
            </div>
            <p className="text-sm">{decision.recommendation || "No recommendation provided."}</p>
            <p className="text-xs text-muted-foreground mt-1">
              By {shortId(decision.recommender_id)} on{" "}
              {decision.created_at ? formatDateTime(decision.created_at) : "—"}
            </p>
          </div>

          {/* Approval (if present) */}
          {decision.approver_id && (
            <div className="rounded-lg border p-4 bg-green-50 dark:bg-green-950/20">
              <div className="flex items-center gap-2 mb-2">
                <User className="h-4 w-4" />
                <p className="font-medium text-sm">Approval</p>
              </div>
              <p className="text-sm">{decision.approval_rationale || "No reason provided."}</p>
              <p className="text-xs text-muted-foreground mt-1">
                By {shortId(decision.approver_id)} on{" "}
                {decision.decided_at ? formatDateTime(decision.decided_at) : "—"}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Actions — while the decision is open, or to retry a failed execution */}
      {(decision.status === "pending_approval" || decision.status === "escalated") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              Decide
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DecisionActionButtons
              key={`${user.id}:${decision.id}:${decision.payload_version}`}
              decisionId={decision.id}
              payloadVersion={decision.payload_version ?? 1}
              mode={decision.recommender_id === user.id ? "withdraw" : "decide"}
              foundation={decision.foundation}
              blockedReason={decision.blockedReason}
            />
          </CardContent>
        </Card>
      )}
      {decision.status === "approved" && decision.execution_status === "failed" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              Update failed
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DecisionActionButtons
              decisionId={decision.id}
              payloadVersion={decision.payload_version ?? 1}
              mode="retry"
              blockedReason={
                role === "admin"
                  ? null
                  : "An admin can retry this update. It has been reported to them."
              }
            />
          </CardContent>
        </Card>
      )}

      {/* Timeline */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5" />
            Decision timeline
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!timelineEvents?.length ? (
            <p className="text-sm text-muted-foreground">No timeline events recorded.</p>
          ) : (
            <div className="space-y-3">
              {timelineEvents.map((event) => (
                <div
                  key={event.id as string}
                  className="flex items-start gap-3 border-l-2 pl-4 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{governanceLabel(event.event_type)}</p>
                    {timelineLines(event.detail).map((line) => (
                      <p
                        key={line}
                        className="whitespace-pre-line break-words text-xs text-muted-foreground"
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                  <time className="text-xs text-muted-foreground flex-shrink-0">
                    {formatDateTime(event.created_at as string)}
                  </time>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
