"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { VIEWER_CHECK_EVENT } from "@/lib/engagement";
import { useAuth } from "@/hooks/use-auth";
import { useSignedInShell } from "@/components/providers/session-hint-provider";

const PrelaunchBannerDialog = dynamic(
  () => import("./prelaunch-banner-dialog").then((mod) => mod.PrelaunchBannerDialog),
  { ssr: false }
);

// Full-screen viewers cover the page and have their own controls; task pages
// (posting, the dashboard, staff screens) need their first tap to reach the page.
// The account pages show messages about sign-in and email links, which often open
// in a browser that has not seen the pop-up yet: it must not cover them.
const BANNER_BLOCKED_PATH_PREFIXES = [
  "/video-mode",
  "/post/",
  "/dashboard",
  "/admin",
  "/verification",
  "/verify/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
];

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
 * visit; the site works normally behind it. Signed-in members never see it
 * (on any page): they are already using the site, not previewing it. While the
 * session is still loading, a device with a session counts as signed in, so
 * the pop-up never flashes up for a member.
 */
export function PrelaunchBanner() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // A "not a robot" check on screen: the pop-up steps aside until it is done,
  // so the check is never covered and focus stays with it.
  const [checking, setChecking] = useState(false);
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

  // The page behind doesn't scroll while the pop-up is open. The lock is on
  // <html>: on <body> it turned the body into a scroll container, and the
  // sticky header then left the screen on a scrolled page (globals.css).
  useEffect(() => {
    if (!open || checking) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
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
