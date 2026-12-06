"use client";

import dynamic from "next/dynamic";

/**
 * The install banner, loaded after the page instead of in every page's first
 * script (finding 251: mobile blocking time). It renders nothing on the server
 * or the first paint anyway, and the early inline script in the root layout
 * keeps Chrome's install event until it arrives.
 */
export const DeferredPwaInstallPrompt = dynamic(
  () => import("./pwa-install-prompt").then((mod) => mod.PwaInstallPrompt),
  { ssr: false }
);
