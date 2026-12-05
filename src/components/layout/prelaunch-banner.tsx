"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useSignedInShell } from "@/components/providers/session-hint-provider";
import { useAuth } from "@/hooks/use-auth";
import { VIEWER_CHECK_EVENT } from "@/lib/engagement";

const PrelaunchBannerDialog = dynamic(
  () => import("./prelaunch-banner-dialog").then((mod) => mod.PrelaunchBannerDialog),
  { ssr: false }
);

// Full-screen viewers cover the page and have their own controls; task pages
// (posting, the dashboard, staff screens) need their first tap to reach the page.
const BANNER_BLOCKED_PATH_PREFIXES = ["/video-mode", "/post/", "/dashboard", "/admin"];

// Tab storage: closing the tab (or the browser) forgets it, so the pop-up shows
// again the next time the site is opened, but not on every page or reload.
const CLOSED_STORAGE_KEY = "vm-prelaunch-banner-closed";

/** A short pause after the page appears, so the pop-up pops in on top of it. */
const POP_UP_DELAY_MS = 300;

function wasClosedInThisTab() {
  try {
    return window.sessionStorage.getItem(CLOSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberClosed() {
  try {
    window.sessionStorage.setItem(CLOSED_STORAGE_KEY, "1");
  } catch {
    // Storage can be blocked; the pop-up then shows again on the next full load.
  }
}

/**
 * Full-screen "Launching soon" pop-up shown each time a visitor opens the site.
 * Escape, the close button or "Explore the site" closes it for the rest of that
 * visit; the site works normally behind it. Signed-in members never see it.
 */
export function PrelaunchBanner() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // A "not a robot" check on screen: the pop-up steps aside until it is done,
  // so the check is never covered and focus stays with it.
  const [checking, setChecking] = useState(false);
  // The header's own signed-in test: members are already in, so no join prompt.
  const signedIn = useSignedInShell(useAuth());
  const blocked =
    signedIn || BANNER_BLOCKED_PATH_PREFIXES.some((prefix) => pathname?.startsWith(prefix));

  useEffect(() => {
    const onCheck = (event: Event) =>
      setChecking(Boolean((event as CustomEvent<{ pending?: boolean }>).detail?.pending));
    window.addEventListener(VIEWER_CHECK_EVENT, onCheck);
    return () => window.removeEventListener(VIEWER_CHECK_EVENT, onCheck);
  }, []);

  // Open just after hydration, so it arrives on a settled page.
  // Warm the dialog chunk during the 300 ms pause only for visitors who will see it.
  useEffect(() => {
    if (blocked || wasClosedInThisTab()) return;
    void import("./prelaunch-banner-dialog");
    const timer = window.setTimeout(() => setOpen(true), POP_UP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [blocked]);

  // The page behind doesn't scroll while the pop-up is open.
  useEffect(() => {
    if (!open || checking) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, checking]);

  if (blocked || !open || checking) return null;

  return (
    <PrelaunchBannerDialog
      open={open && !checking}
      onClose={() => {
        rememberClosed();
        setOpen(false);
      }}
    />
  );
}
