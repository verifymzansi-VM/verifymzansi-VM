import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { readDashboardSidebarBadges } from "@/lib/dashboard/sidebar-badges";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardShell initialBadges={await readDashboardSidebarBadges()}>{children}</DashboardShell>
  );
}
