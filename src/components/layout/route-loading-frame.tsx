"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** Pages that draw no site header, so their loading frame must not draw one either. */
const HEADERLESS_PREFIXES = ["/banned", "/offline"];

function isHeaderless(pathname: string): boolean {
  return HEADERLESS_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Picks the loading frame that matches the page being opened, so the first
 * paint already has the layout the page will have: the site header on every
 * page that shows one, and the showroom on the homepage. Without this, a phone
 * first painted a plain placeholder page that then changed into the real one.
 */
export function RouteLoadingFrame({
  header,
  home,
  page,
}: {
  header: ReactNode;
  home: ReactNode;
  page: ReactNode;
}) {
  const pathname = usePathname() ?? "";

  if (pathname === "/") {
    return (
      <div className="flex min-h-screen flex-col">
        {header}
        {home}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      {isHeaderless(pathname) ? null : header}
      {page}
    </div>
  );
}
