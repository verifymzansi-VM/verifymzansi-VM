"use client";

import { BrandShield, BrandShieldAlert as ShieldAlert } from "@/components/shared/brand-shield";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import {
  Menu,
  X,
  LayoutDashboard,
  Settings,
  LogOut,
  Loader2,
  Sun,
  Moon,
  Search,
  LifeBuoy,
  Smartphone,
  Tag,
  User,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "../shared/brand-logo";
import { TrustPatch } from "@/components/trust/trust-patch";
import { ID_REVIEWED_TRUST_LEVEL } from "@/lib/business-verification/public";
import { MarketplaceSwitcher } from "./marketplace-switcher";
import { VideoModeEntry } from "@/components/video-mode/video-mode-entry";
import { useAuth } from "@/hooks/use-auth";
import { useSignedInShell } from "@/components/providers/session-hint-provider";
import { ErrorBoundary } from "@/components/shared/error-boundary";
import { cn } from "@/lib/utils";
import type { TrustLevel } from "@/types/enums";

const LOGIN_HREF = "/login?authFresh=20260515";

/** Remembers, on this device, that the signed-in person is ID reviewed. */
const ID_REVIEWED_KEY = "vm:header-id-reviewed";

function readIdReviewedHint(): boolean {
  try {
    return window.localStorage.getItem(ID_REVIEWED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeIdReviewedHint(reviewed: boolean) {
  try {
    if (reviewed) window.localStorage.setItem(ID_REVIEWED_KEY, "1");
    else window.localStorage.removeItem(ID_REVIEWED_KEY);
  } catch {
    // Storage blocked: the header simply waits for the session, as before.
  }
}

const noSubscribe = () => () => {};
const REGISTER_HREF = "/register?authFresh=20260515";

const NotificationBell = dynamic(
  () => import("@/components/notification-bell").then((mod) => mod.NotificationBell),
  {
    loading: () => <span className="inline-block h-9 w-9" aria-hidden="true" />,
  }
);
const LiveLeadNotifier = dynamic(() =>
  import("@/components/notifications/live-lead-notifier").then((mod) => mod.LiveLeadNotifier)
);
const LeadNotificationPermissionPrompt = dynamic(() =>
  import("@/components/notifications/lead-notification-permission-prompt").then(
    (mod) => mod.LeadNotificationPermissionPrompt
  )
);
const HeaderAccountMenu = dynamic(
  () => import("./header-account-menu").then((mod) => mod.HeaderAccountMenu),
  {
    loading: () => (
      <button
        type="button"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-brand-gold bg-brand-gold"
        aria-label="Account menu"
      >
        <User aria-hidden="true" className="h-4 w-4 text-amber-950" />
      </button>
    ),
  }
);

interface HeaderProps {
  /** Pass `true` to skip the session check (e.g. dashboard layout already knows). */
  isAuthenticated?: boolean;
  displayName?: string;
  trustLevel?: TrustLevel;
  /**
   * The shared route loading frame draws the header too. While a page streams
   * in, the frame and the page are briefly in the document together, so the
   * frame's copy is inert, hidden from assistive technology and carries no ids
   * or test ids: those belong to the page's own header.
   */
  loadingFrame?: boolean;
}

export function Header(props: HeaderProps) {
  return (
    <ErrorBoundary
      label="Header"
      fallback={
        <header className="glass-panel sticky top-0 z-40 w-full">
          <div className="container-page flex h-16 items-center">
            <Link href="/" prefetch={false} className="text-lg font-bold">
              VerifyMzansi
            </Link>
          </div>
        </header>
      }
    >
      <HeaderInner {...props} />
    </ErrorBoundary>
  );
}

function HeaderInner({
  isAuthenticated: isAuthProp,
  displayName: displayNameProp,
  trustLevel: trustLevelProp = 0,
  loadingFrame = false,
}: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { theme, resolvedTheme, setTheme } = useTheme();

  // Use the shared auth store via useAuth() instead of a duplicate Supabase subscription
  const auth = useAuth();

  const signedInShell = useSignedInShell(auth);
  const isAuthenticated = isAuthProp ?? signedInShell;
  const finalDisplayName = displayNameProp || auth.user?.displayName || "";
  const email = auth.user?.email || "";
  // The photo link comes with the profile the shared auth store already reads.
  const avatarUrl = auth.profile?.avatar_url ?? null;
  const initials = finalDisplayName
    ? finalDisplayName
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : auth.isLoading
      ? "" // The session hint can show the avatar before the name has loaded.
      : "U";
  // The circle is never blank: a person shows until there are initials or a photo.
  const showPersonIcon = !initials && !avatarUrl;
  const hasAdminAccess = auth.isStaff; // moderators, governors and admins
  const activeTheme = theme === "system" ? resolvedTheme : theme;
  const isDarkMode = activeTheme === "dark";
  const nextTheme = isDarkMode ? "light" : "dark";

  // Visitors see Get verified with the rest of the bar. Signed in, its place is
  // kept empty until the session says whether the ID is reviewed. Someone already
  // ID reviewed sees their badge straight away, from a note this device keeps
  // once the session has said so.
  const idReviewedHint = useSyncExternalStore(noSubscribe, readIdReviewedHint, () => false);
  const sessionKnown = Boolean(trustLevelProp) || !auth.isLoading;
  const sessionIdReviewed = (trustLevelProp || auth.trustLevel) >= ID_REVIEWED_TRUST_LEVEL;
  const idReviewed = sessionKnown ? sessionIdReviewed : idReviewedHint;
  useEffect(() => {
    if (!auth.isLoading) writeIdReviewedHint(auth.isAuthenticated && sessionIdReviewed);
  }, [auth.isAuthenticated, auth.isLoading, sessionIdReviewed]);

  const handleThemeToggle = useCallback(() => {
    setTheme(nextTheme);
  }, [nextTheme, setTheme]);

  const renderThemeToggle = (className?: string) => (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleThemeToggle}
      aria-label="Toggle theme"
      title="Toggle theme"
      className={cn("header-action rounded-full", className)}
    >
      <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
    </Button>
  );

  // The phone tab bar carries Search unless Video mode has its place; then the header does.
  const renderSearchLink = (className?: string) => (
    <Link
      href="/search"
      prefetch={false}
      aria-label="Search"
      title="Search"
      className={cn(
        "header-action h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        className
      )}
    >
      <Search className="h-4 w-4" />
    </Link>
  );

  // Same shield and words as the phone tab bar's Get verified.
  // Plain <a> ensures a full document load so /verification receives its verification CSP/Permissions-Policy directly.
  const renderVerifyLink = (className?: string) => (
    <Button asChild variant="ghost" size="sm" className={cn("header-action gap-1.5", className)}>
      <a href="/verification">
        <BrandShield className="h-4 w-4" aria-hidden="true" />
        Get verified
      </a>
    </Button>
  );

  // Close mobile menu on Escape key
  const handleEscape = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && mobileOpen) {
        setMobileOpen(false);
        mobileToggleRef.current?.focus();
      }
    },
    [mobileOpen]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [handleEscape]);

  // This is an inline disclosure, so the page remains scrollable while it is open.
  // Reset it at the desktop breakpoint instead of keeping a hidden menu open.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1280px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  // Scroll-aware header treatment: blur + subtle shadow once the page scrolls
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Swipe the open menu up to close it, as on a phone sheet. It only takes over
  // once the menu is scrolled to its end, so a swipe still scrolls a long menu.
  const menuSwipe = useRef<{ x: number; y: number; dy: number; armed: boolean } | null>(null);
  const onMenuTouchStart = (event: React.TouchEvent<HTMLElement>) => {
    const nav = event.currentTarget;
    const touch = event.touches[0];
    if (!touch || event.touches.length > 1) return;
    menuSwipe.current = {
      x: touch.clientX,
      y: touch.clientY,
      dy: 0,
      armed: nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 2,
    };
  };
  const onMenuTouchMove = (event: React.TouchEvent<HTMLElement>) => {
    const swipe = menuSwipe.current;
    const touch = event.touches[0];
    if (!swipe || !touch) return;
    const nav = event.currentTarget;
    if (!swipe.armed) {
      // Scrolled to the end during this swipe: start following from here.
      if (nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2) return;
      swipe.armed = true;
      swipe.y = touch.clientY;
      swipe.x = touch.clientX;
    }
    const dy = touch.clientY - swipe.y;
    const dx = touch.clientX - swipe.x;
    if (dy >= 0 || Math.abs(dx) > Math.abs(dy)) {
      swipe.dy = 0;
      nav.style.transform = "";
      nav.style.opacity = "";
      return;
    }
    swipe.dy = dy;
    nav.style.transition = "none";
    nav.style.transform = `translateY(${dy * 0.6}px)`;
    nav.style.opacity = String(Math.max(0.4, 1 + dy / 400));
  };
  const onMenuTouchEnd = (event: React.TouchEvent<HTMLElement>) => {
    const swipe = menuSwipe.current;
    menuSwipe.current = null;
    const nav = event.currentTarget;
    nav.style.transition = "";
    nav.style.transform = "";
    nav.style.opacity = "";
    if (swipe && swipe.dy < -60) setMobileOpen(false);
  };

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await auth.signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header
      inert={loadingFrame || undefined}
      aria-hidden={loadingFrame || undefined}
      className={cn(
        "glass-panel sticky top-0 z-40 isolate w-full transition-all duration-300",
        scrolled ? "elev-sm" : "shadow-none"
      )}
    >
      {isAuthenticated ? (
        <>
          <LiveLeadNotifier userId={auth.user?.id} />
          <LeadNotificationPermissionPrompt enabled={isAuthenticated} />
        </>
      ) : null}

      {/* Wider than the page body on big screens, so the bar reaches towards the edges. */}
      <div className="mx-auto grid h-16 w-full max-w-[2000px] grid-cols-[minmax(0,1fr)_auto] page-padding xl:px-10 2xl:px-12 items-center gap-3 md:h-[4.25rem] xl:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]">
        <div className="flex min-w-0 items-center gap-1.5 xl:justify-self-start">
          <Link
            href="/"
            prefetch={false}
            aria-label="VerifyMzansi — Home"
            className="group flex min-w-0 items-center gap-2 rounded-lg sm:gap-3"
          >
            <BrandLogo
              size="md"
              variant="transparent"
              priority
              // Signed in on a phone under 360px, three 44px buttons share the bar: the shield
              // stays, the wordmark steps aside so every button keeps a full-size target.
              className={cn(
                "header-phone-logo",
                isAuthenticated && "max-[359px]:[&>span:last-child]:hidden"
              )}
              imageClassName="transition-transform duration-200 group-hover:scale-105"
              wordClassName="xl:text-[1.3rem]"
            />
          </Link>
          {/* Desktop: Advertise and Pricing sit beside the logo so both sides weigh about the
              same and the area tabs stay centred on the page. Pricing, and Get verified for
              visitors, wait for 1440 px; narrower, they would push into the tabs. */}
          <div className="ml-2 hidden items-center gap-0.5 xl:flex">
            <Button asChild variant="ghost" size="sm" className="header-action px-2.5">
              <Link href="/advertise" prefetch={false}>
                Advertise
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="header-action hidden gap-1.5 px-2.5 2xl:inline-flex"
            >
              <Link href="/pricing" prefetch={false}>
                <Tag className="h-4 w-4" aria-hidden="true" />
                Pricing
              </Link>
            </Button>
          </div>
        </div>

        {/* Marketplace Switcher — compact row below xl, where the full bar would overlap the actions */}
        <div className="hidden min-w-0 xl:flex xl:justify-self-center">
          <MarketplaceSwitcher />
        </div>

        {/* Desktop Right — Auth */}
        <div className="hidden items-center gap-2 xl:flex xl:justify-self-end 2xl:max-[1519px]:gap-1.5">
          {renderSearchLink("flex")}
          {/* Theme toggle */}
          {renderThemeToggle("relative")}

          {isAuthenticated ? (
            <>
              <NotificationBell userId={auth.user?.id} />
              {idReviewed ? (
                <a
                  href="/verification"
                  className="inline-flex h-9 items-center rounded-full px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <TrustPatch kind="id" interactive={false} label="ID reviewed: your badges" />
                </a>
              ) : sessionKnown ? (
                renderVerifyLink()
              ) : (
                <span
                  inert
                  aria-hidden="true"
                  className="invisible"
                  data-testid={loadingFrame ? undefined : "verify-slot"}
                >
                  {renderVerifyLink()}
                </span>
              )}
              <Button
                asChild
                variant="tinted"
                size="sm"
                className="header-action rounded-full px-4 font-semibold"
              >
                <Link href="/post/create" prefetch={false}>
                  + Post
                </Link>
              </Button>

              {/* User avatar dropdown */}
              <span className="relative inline-flex">
                <HeaderAccountMenu
                  avatarUrl={avatarUrl}
                  initials={initials}
                  finalDisplayName={finalDisplayName}
                  email={email}
                  hasAdminAccess={hasAdminAccess}
                  signingOut={signingOut}
                  onSignOut={handleSignOut}
                />
                {showPersonIcon ? (
                  <User
                    aria-hidden="true"
                    data-testid={loadingFrame ? undefined : "account-person-icon"}
                    className="pointer-events-none absolute inset-0 m-auto h-4 w-4 text-amber-950"
                  />
                ) : null}
              </span>
            </>
          ) : (
            <>
              {renderVerifyLink("hidden 2xl:inline-flex")}
              <Button
                asChild
                variant="outline"
                className="header-action rounded-full border-brand-green/40 hover:border-brand-green hover:bg-brand-green/5 hover:text-link"
                size="sm"
              >
                <a href={LOGIN_HREF}>Sign in</a>
              </Button>
              <Button
                asChild
                variant="tinted"
                size="sm"
                className="header-action rounded-full px-4 font-semibold"
              >
                <a href={REGISTER_HREF}>Register</a>
              </Button>
            </>
          )}
        </div>

        {/* Mobile actions stay visible when the menu is closed. */}
        {/* Theme, search, alerts and the menu always share the bar. Under 410 px the
            buttons step down to 40 px and the logo shrinks a little so all of them fit. */}
        <div className="header-phone-actions flex shrink-0 items-center gap-1 justify-self-end xl:hidden">
          {renderThemeToggle("relative h-11 w-11 shrink-0")}
          {/* Phones: Video mode holds the tab bar's second slot, so Search sits here. */}
          {renderSearchLink("flex shrink-0")}
          {isAuthenticated && <NotificationBell userId={auth.user?.id} />}
          <button
            ref={mobileToggleRef}
            type="button"
            className="relative z-[120] flex h-11 w-11 items-center justify-center rounded-full p-2 touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-controls={loadingFrame ? undefined : "mobile-nav-menu"}
            aria-expanded={mobileOpen}
            data-testid={loadingFrame ? undefined : "mobile-menu-toggle"}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Marketplace Tabs — always visible on mobile */}
      <div className="xl:hidden w-full border-t border-border/40">
        <div className="flex items-center gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <MarketplaceSwitcher />
          </div>
          <VideoModeEntry />
        </div>
      </div>

      {/* Mobile Menu */}
      <nav
        id={loadingFrame ? undefined : "mobile-nav-menu"}
        aria-label="Mobile navigation"
        hidden={!mobileOpen}
        onTouchStart={onMenuTouchStart}
        onTouchMove={onMenuTouchMove}
        onTouchEnd={onMenuTouchEnd}
        onTouchCancel={onMenuTouchEnd}
        className={`xl:hidden max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain border-t border-border/60 bg-background/95 backdrop-blur-xl ${
          mobileOpen ? "animate-fade-in-up" : "hidden"
        }`}
      >
        <div className="container-page space-y-4 py-4 pb-safe">
          <div className="flex flex-col gap-2">
            {isAuthenticated ? (
              <>
                {/* Mobile user info */}
                <div className="flex items-center gap-3 px-1 py-2">
                  <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-brand-gold bg-brand-gold text-xs font-bold text-amber-950">
                    {avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={avatarUrl}
                        alt=""
                        className="absolute inset-0 aspect-square h-full w-full"
                      />
                    ) : showPersonIcon ? (
                      <User aria-hidden="true" className="h-4 w-4" />
                    ) : (
                      initials
                    )}
                  </span>
                  <div className="flex flex-col flex-1">
                    <span className="text-sm font-semibold">
                      {finalDisplayName || "My Account"}
                    </span>
                    {email && <span className="text-xs text-muted-foreground">{email}</span>}
                  </div>
                </div>
                <Link
                  href="/dashboard"
                  prefetch={false}
                  className="flex min-h-11 items-center gap-2 py-2 text-sm font-medium"
                  onClick={() => setMobileOpen(false)}
                >
                  <LayoutDashboard className="h-4 w-4" />
                  Dashboard
                </Link>
                <a
                  href="/verification"
                  className="flex min-h-11 items-center gap-2 py-2 text-sm font-medium"
                  onClick={() => setMobileOpen(false)}
                >
                  <BrandShield className="h-4 w-4" />
                  Verification
                </a>
                <Link
                  href="/dashboard/settings"
                  prefetch={false}
                  className="flex min-h-11 items-center gap-2 py-2 text-sm font-medium"
                  onClick={() => setMobileOpen(false)}
                >
                  <Settings className="h-4 w-4" />
                  Settings
                </Link>
                {hasAdminAccess && (
                  <Link
                    href="/admin"
                    prefetch={false}
                    className="flex min-h-11 items-center gap-2 py-2 text-sm font-medium"
                    onClick={() => setMobileOpen(false)}
                  >
                    <ShieldAlert className="h-4 w-4" />
                    Admin
                  </Link>
                )}
                <Button asChild variant="tinted" className="w-full rounded-full font-semibold">
                  <Link href="/post/create" prefetch={false} onClick={() => setMobileOpen(false)}>
                    + Post
                  </Link>
                </Button>
                <Button asChild variant="outline" className="w-full rounded-full">
                  <Link href="/advertise" prefetch={false} onClick={() => setMobileOpen(false)}>
                    Advertise
                  </Link>
                </Button>
                <button
                  className="flex min-h-11 items-center gap-2 py-2 text-sm font-medium text-destructive disabled:opacity-50"
                  disabled={signingOut}
                  onClick={() => {
                    setMobileOpen(false);
                    handleSignOut();
                  }}
                >
                  {signingOut ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogOut className="h-4 w-4" />
                  )}
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </>
            ) : (
              <>
                <Button asChild variant="outline" className="w-full rounded-full">
                  <Link href="/advertise" prefetch={false} onClick={() => setMobileOpen(false)}>
                    Advertise
                  </Link>
                </Button>
                <Button asChild variant="outline" className="w-full rounded-full">
                  <a href={LOGIN_HREF} onClick={() => setMobileOpen(false)}>
                    Sign in
                  </a>
                </Button>
                <Button asChild variant="tinted" className="w-full rounded-full font-semibold">
                  <a href={REGISTER_HREF} onClick={() => setMobileOpen(false)}>
                    Register
                  </a>
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-col border-t border-border/60 pt-2">
            <Link
              href="/safety"
              prefetch={false}
              className="flex min-h-11 items-center gap-2 text-sm font-medium"
              onClick={() => setMobileOpen(false)}
            >
              <LifeBuoy className="h-4 w-4" />
              Safety Centre
            </Link>
            <Link
              href="/pricing"
              prefetch={false}
              className="flex min-h-11 items-center gap-2 text-sm font-medium"
              onClick={() => setMobileOpen(false)}
            >
              <Tag className="h-4 w-4" />
              Pricing
            </Link>
            {/* Hidden inside the installed app, where it has nothing left to offer. */}
            <Link
              href="/install"
              prefetch={false}
              className="mt-2 flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand-green-100 px-5 text-base font-semibold text-link dark:bg-muted [@media(display-mode:standalone)]:hidden"
              onClick={() => setMobileOpen(false)}
            >
              <Smartphone className="h-4 w-4" />
              Get the app
            </Link>
          </div>
          {/* A grab handle: tap it, or swipe the menu up, to close it like a phone sheet. */}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
            className="mx-auto flex h-8 w-24 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden="true" className="h-1.5 w-12 rounded-full bg-border" />
          </button>
        </div>
      </nav>
    </header>
  );
}
