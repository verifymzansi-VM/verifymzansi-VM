import { requireStaff } from "@/lib/auth/require-staff";
import { readGovernanceMetrics } from "@/lib/services/governance-metrics";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarChart3, TrendingUp, AlertTriangle, CheckCircle } from "lucide-react";

export const metadata = {
  title: "Oversight — Governance",
  description: "Oversight analytics for governance controllers.",
};

export default async function GovernanceOversightPage() {
  await requireStaff("oversight:view");

  const { total, approved, rejected, overridden } = await readGovernanceMetrics();
  const approvalRate = total > 0 ? Math.round((approved / total) * 100) : 0;
  const overrideRate = total > 0 ? Math.round((overridden / total) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Oversight"
        description="Governance quality metrics and decision analytics."
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Oversight" }]}
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Decisions</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Approval Rate</CardTitle>
            <CheckCircle className="h-4 w-4 text-meaning-ok" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{approvalRate}%</div>
            <p className="text-xs text-muted-foreground">
              {approved} approved / {rejected} rejected
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Override Rate</CardTitle>
            <AlertTriangle className="h-4 w-4 text-meaning-warn" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{overrideRate}%</div>
            <p className="text-xs text-muted-foreground">{overridden} overridden</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Decision Volume</CardTitle>
            <TrendingUp className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{total}</div>
            <p className="text-xs text-muted-foreground">all time</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
