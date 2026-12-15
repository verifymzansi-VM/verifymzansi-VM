"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * Loading frames for the sections that sit inside their own layout. On a full
 * page load the shared loading frame paints before the section's layout and
 * its own loading screen, so it draws that same layout and loading screen:
 * the change from one to the other is then invisible.
 */
export type SectionFrames = {
  /** Homepage: header and showroom placeholder. */
  home: ReactNode;
  /** Sign-in and sign-up pages: the auth shell, which has no site header. */
  auth: ReactNode;
  market: ReactNode;
  businessDetail: ReactNode;
  promotionEvents: ReactNode;
  tourism: ReactNode;
  tourismDetail: ReactNode;
  dashboard: ReactNode;
  dashboardBusinesses: ReactNode;
  dashboardLeads: ReactNode;
  dashboardListings: ReactNode;
  dashboardMetrics: ReactNode;
  dashboardProfile: ReactNode;
  admin: ReactNode;
  verification: ReactNode;
  dsar: ReactNode;
};

const AUTH_PREFIXES = ["/login", "/register", "/forgot-password", "/reset-password", "/auth"];

/** Pages that draw no site header, so their loading frame must not draw one either. */
const HEADERLESS_PREFIXES = ["/banned", "/offline"];

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Has one more path part after the prefix, e.g. `/listing/abc` under `/listing`. */
function detailOf(pathname: string, prefix: string): boolean {
  return pathname.startsWith(`${prefix}/`) && pathname.length > prefix.length + 1;
}

export function pickSectionFrame(pathname: string, frames: SectionFrames): ReactNode | undefined {
  if (pathname === "/") return frames.home;
  if (AUTH_PREFIXES.some((prefix) => under(pathname, prefix))) return frames.auth;

  if (under(pathname, "/promotions/events")) return frames.promotionEvents;
  if (detailOf(pathname, "/mzansi-business")) return frames.businessDetail;
  if (["/mzansi-market", "/mzansi-business", "/promotions"].some((p) => under(pathname, p))) {
    return frames.market;
  }
  if (detailOf(pathname, "/tourism-events")) return frames.tourismDetail;
  if (under(pathname, "/tourism-events")) return frames.tourism;

  if (under(pathname, "/dashboard/businesses")) return frames.dashboardBusinesses;
  if (under(pathname, "/dashboard/leads")) return frames.dashboardLeads;
  if (under(pathname, "/dashboard/listings")) return frames.dashboardListings;
  if (under(pathname, "/dashboard/metrics")) return frames.dashboardMetrics;
  if (under(pathname, "/dashboard/profile")) return frames.dashboardProfile;
  if (under(pathname, "/dashboard")) return frames.dashboard;

  if (under(pathname, "/admin")) return frames.admin;
  if (under(pathname, "/verification")) return frames.verification;
  if (under(pathname, "/dsar")) return frames.dsar;
  return undefined;
}

/**
 * Picks the loading frame that matches the page being opened, so the first
 * paint already has the layout the page will have. Without this, a phone
 * first painted a plain placeholder page that then changed into the real one.
 */
export function RouteLoadingFrame({
  header,
  page,
  sections,
}: {
  header: ReactNode;
  /** Placeholders for a page that has no loading screen of its own. */
  page: ReactNode;
  sections: SectionFrames;
}) {
  const pathname = usePathname() ?? "";

  if (pathname === "/") {
    return (
      <div className="flex min-h-screen flex-col">
        {header}
        {sections.home}
      </div>
    );
  }

  const section = pickSectionFrame(pathname, sections);
  if (section !== undefined) return <>{section}</>;

  return (
    <div className="flex min-h-screen flex-col">
      {HEADERLESS_PREFIXES.some((prefix) => under(pathname, prefix)) ? null : header}
      {page}
    </div>
  );
}
