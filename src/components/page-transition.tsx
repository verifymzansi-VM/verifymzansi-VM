"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Set once the first page has mounted; later pages are in-app navigations. */
let firstPageShown = false;

/**
 * Route wrapper rendered by the root template on every page.
 *
 * In-app navigations fade the new page in. The first page of a visit does not:
 * fading it started the very first paint (often the loading frame on a phone)
 * at a third of its opacity, so the site opened washed out. The server and the
 * hydrating render both leave the class off, so the markup always matches.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const animate = firstPageShown;

  useEffect(() => {
    firstPageShown = true;
  }, []);

  return (
    <div
      key={pathname}
      className={
        animate ? "page-enter flex-1 flex flex-col min-h-full" : "flex-1 flex flex-col min-h-full"
      }
    >
      {children}
    </div>
  );
}
