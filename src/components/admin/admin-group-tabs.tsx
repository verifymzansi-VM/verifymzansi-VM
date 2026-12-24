"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef } from "react";
import { navEntryForPath, navItemForPath, waitingIn, type NavSectionView } from "@/lib/admin/nav";
import type { StaffNavCounts } from "@/lib/services/staff-dashboard";
import { cn } from "@/lib/utils";
import { waitingLabel, WaitingMark } from "./waiting-mark";

/**
 * The tabs of the open menu item, above the page. They are links to pages
 * with their own address and their own access check, and list only the pages
 * this person may open. They wrap on a phone, so nothing scrolls sideways.
 */
export function AdminGroupTabs({
  sections,
  counts,
}: {
  sections: NavSectionView[];
  counts: StaffNavCounts;
}) {
  const pathname = usePathname();
  const entry = navEntryForPath(sections, pathname);
  const openHref = navItemForPath(pathname)?.href;
  const ref = useRef<HTMLElement>(null);

  // Next.js leaves the window where it is when the new page's own start is in
  // view, which these tabs make possible in a window scrolled a little down.
  // Opening a page always shows its start, the tabs included.
  useLayoutEffect(() => {
    const tabs = ref.current;
    if (tabs && window.scrollY > 0 && window.scrollY < tabs.offsetTop + tabs.offsetHeight)
      window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);

  if (!entry || entry.pages.length < 2) return null;
  return (
    <nav
      ref={ref}
      aria-label={`${entry.label} tabs`}
      className="mb-4 rounded-xl border bg-card p-1 sm:mb-6 print:hidden"
    >
      <ul className="flex flex-wrap gap-1">
        {entry.pages.map((page) => {
          const waiting = waitingIn([page], counts);
          const status = waitingLabel([page], waiting);
          const isOpen = page.href === openHref;
          return (
            <li key={page.href}>
              <Link
                href={page.href}
                aria-current={isOpen ? (pathname === page.href ? "page" : "true") : undefined}
                aria-label={status ? `${page.label}${status}` : undefined}
                title={waiting.unread ? "Count unavailable" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isOpen
                    ? "bg-primary/10 font-semibold text-primary ring-1 ring-primary/20"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {page.label}
                <WaitingMark {...waiting} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
