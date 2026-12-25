import { requireStaff } from "@/lib/auth/require-staff";
import { unstable_rethrow } from "next/navigation";
import { createLogger } from "@/lib/utils/logger";
import { readGovernanceMetrics } from "@/lib/services/governance-metrics";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarChart3, AlertTriangle, CheckCircle } from "lucide-react";

export const metadata = {
  title: "Oversight — Governance",
  description: "Oversight analytics for governance controllers.",
};

function Header() {
  return (
    <PageHeader
      title="Oversight"
      description="Governance quality metrics and decision analytics."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Oversight" }]}
    />
  );
}

export default async function GovernanceOversightPage() {
  await requireStaff("oversight:view");

  let metrics: Awaited<ReturnType<typeof readGovernanceMetrics>>;
  try {
    metrics = await readGovernanceMetrics();
  } catch (error) {
    unstable_rethrow(error);
    createLogger("GovernanceOversight").error("Governance figures read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">Oversight figures could not be loaded. Refresh to try again.</p>
      </div>
    );
  }
  const { total, approved, rejected, overridden } = metrics;
  const share = (part: number) => `${Math.round((part / total) * 100)}%`;

  return (
    <div className="space-y-6">
      <Header />

      {total === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No decisions yet. The figures appear once the first decision is proposed.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total decisions</CardTitle>
              <BarChart3 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{total}</div>
              <p className="text-xs text-muted-foreground">all time</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Approval rate</CardTitle>
              <CheckCircle className="h-4 w-4 text-meaning-ok" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{share(approved)}</div>
              <p className="text-xs text-muted-foreground">
                {approved} approved / {rejected} rejected
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Override rate</CardTitle>
              <AlertTriangle className="h-4 w-4 text-meaning-warn" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{share(overridden)}</div>
              <p className="text-xs text-muted-foreground">{overridden} overridden</p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
