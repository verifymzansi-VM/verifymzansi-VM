"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { isPwaInstallPromptRouteAllowed } from "@/components/layout/mobile-nav-paths";

const MOBILE_VIEWPORT_QUERY = "(max-width: 767px)";

const LazyPwaInstallPrompt = dynamic(
  () => import("./pwa-install-prompt").then((mod) => mod.PwaInstallPrompt),
  { ssr: false }
);

/**
 * The install banner, loaded only on mobile viewports and eligible routes
 * instead of in every page's first script (finding 251: mobile blocking time).
 * Desktop browsers and blocked routes download 0 bytes of `pwa-install-prompt`.
 */
export function DeferredPwaInstallPrompt() {
  const pathname = usePathname();
  const routeAllowed = isPwaInstallPromptRouteAllowed(pathname);
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    if (!routeAllowed || typeof window === "undefined") return;
    const isMobile =
      typeof window.matchMedia === "function"
        ? window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
        : true;
    const isStandalone =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches;
    if (isMobile && !isStandalone) {
      queueMicrotask(() => setShouldLoad(true));
    }
  }, [routeAllowed]);

  if (!routeAllowed || !shouldLoad) return null;
  return <LazyPwaInstallPrompt />;
}
