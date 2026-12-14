"use client";

import { useCallback, useMemo } from "react";
import { Header } from "@/components/layout/header";
import {
  DashboardSidebar,
  type DashboardSidebarBadges,
} from "@/components/dashboard/dashboard-sidebar";
import { DashboardMobileNav } from "@/components/dashboard/dashboard-mobile-nav";
import { useLeadsUnread } from "@/hooks/use-leads-unread";
import { signOutBrowserSession } from "@/hooks/use-auth";

interface DashboardShellProps {
  initialBadges: DashboardSidebarBadges;
  children: React.ReactNode;
}

export function DashboardShell({ initialBadges, children }: DashboardShellProps) {
  const { unreadCount: unreadLeads } = useLeadsUnread(initialBadges.unreadLeads);
  const sidebarBadges = useMemo(
    () => ({
      ...initialBadges,
      unreadLeads,
    }),
    [initialBadges, unreadLeads]
  );

  const handleSignOut = useCallback(async () => {
    await signOutBrowserSession();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />
      <DashboardMobileNav badges={sidebarBadges} />

      <div className="flex min-w-0 flex-1">
        <DashboardSidebar badges={sidebarBadges} onSignOut={handleSignOut} />

        <main id="main-content" className="w-0 min-w-0 max-w-full flex-1 overflow-x-hidden">
          <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
