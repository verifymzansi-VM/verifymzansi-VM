"use client";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clapperboard, Home, Plus, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { shouldShowMobileNav } from "./mobile-nav-paths";
import { useAuth } from "@/hooks/use-auth";
import { ID_REVIEWED_TRUST_LEVEL } from "@/lib/business-verification/public";
import { useSignedInShell } from "@/components/providers/session-hint-provider";
import { triggerHaptic } from "@/lib/utils/haptics";
import { useOpenVideoMode } from "@/components/video-mode/video-mode-entry";

interface TabDef {
  id: "home" | "video" | "post" | "verify" | "dashboard";
  href: string;
  icon: typeof Home;
  label: string;
  requiresAuth?: boolean;
  /** Extra path prefixes that should light this tab up. */
  activePrefixes?: string[];
}

const TABS: TabDef[] = [
  { id: "home", href: "/", icon: Home, label: "Home" },
  { id: "video", href: "/video-mode", icon: Clapperboard, label: "Video" },
  { id: "post", href: "/post/create", icon: Plus, label: "Post", requiresAuth: true },
  { id: "verify", href: "/verification", icon: ShieldCheck, label: "Get verified" },
  {
    id: "dashboard",
    href: "/dashboard",
    icon: UserRound,
    label: "Account",
    requiresAuth: true,
  },
];

export function MobileNav() {
  const pathname = usePathname();

  if (!shouldShowMobileNav(pathname)) return null;

  return <MobileNavBar pathname={pathname} />;
}

function MobileNavBar({ pathname }: { pathname: string }) {
  const auth = useAuth();
  const isAuthenticated = useSignedInShell(auth);
  // Someone already ID reviewed sees "Verified" (their badges), not an invitation.
  const verified = isAuthenticated && auth.trustLevel >= ID_REVIEWED_TRUST_LEVEL;
  // Search sits in the header on phones, so Video mode takes its slot here.
  const openVideoMode = useOpenVideoMode();

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border/70 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
    >
      <div className="mx-auto flex h-16 max-w-md items-stretch justify-around px-1">
        {TABS.map((tab) => {
          const href = tab.href;
          const resolvedHref =
            tab.requiresAuth && !isAuthenticated
              ? `/login?returnUrl=${encodeURIComponent(href)}`
              : href;
          const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
          const Icon = tab.icon;
          const isPostAction = tab.id === "post";
          const label = tab.id === "verify" && verified ? "Verified" : tab.label;

          if (tab.id === "video") {
            return (
              <a
                key={tab.id}
                href={href}
                onClick={(event) => {
                  triggerHaptic("light");
                  openVideoMode(event);
                }}
                className="group relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {/* Same plain icon as its neighbours. */}
                <span aria-hidden="true" className="flex h-7 w-12 items-center justify-center">
                  <Icon className="h-[22px] w-[22px]" strokeWidth={2} />
                </span>
                <span className="leading-none">{label}</span>
              </a>
            );
          }

          if (tab.id === "verify" && resolvedHref === "/verification") {
            return (
              <a
                key={tab.id}
                href={resolvedHref}
                onClick={() => triggerHaptic("light")}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "group relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-xl text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isActive ? "text-link" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span aria-hidden="true" className="flex h-7 w-12 items-center justify-center">
                  <Icon className="h-[22px] w-[22px]" strokeWidth={isActive ? 2.5 : 2} />
                </span>
                <span className="leading-none">{label}</span>
              </a>
            );
          }

          return (
            <Link
              key={tab.id}
              href={resolvedHref}
              prefetch={false}
              onClick={() => triggerHaptic("light")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-xl text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                isPostAction
                  ? "text-foreground"
                  : isActive
                    ? "text-link"
                    : "text-muted-foreground hover:text-foreground"
              )}
            >
              {isPostAction ? (
                <span
                  aria-hidden="true"
                  className="-mt-1 flex h-10 w-12 items-center justify-center rounded-2xl bg-brand-green-600 text-white shadow-md shadow-brand-green/30 transition-transform group-active:scale-95"
                >
                  <Icon className="h-6 w-6" strokeWidth={2.5} />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                    isActive && "bg-brand-green/10 dark:bg-muted"
                  )}
                >
                  <Icon className="h-[22px] w-[22px]" strokeWidth={isActive ? 2.4 : 2} />
                </span>
              )}
              <span className="leading-none">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
