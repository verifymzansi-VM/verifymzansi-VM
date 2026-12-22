"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePwaInstall } from "@/hooks/use-pwa-install";
import { cn } from "@/lib/utils";

// Only downloaded when someone asks for the steps.
const InstallHelpDialog = dynamic(
  () => import("./install-help-dialog").then((mod) => mod.InstallHelpDialog),
  { ssr: false }
);

/**
 * "Get the app" on phones, for anyone who has not installed it. Unlike the
 * pop-up it cannot be dismissed, so it is always there to come back to.
 */
export function GetAppCard({ className }: { className?: string }) {
  const { environment, canPrompt, promptInstall } = usePwaInstall();
  const [showHelp, setShowHelp] = useState(false);
  const [inView, setInView] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const visible = environment !== null && environment !== "installed";

  // The install pop-up hides while this card is on screen (see pwa-install-prompt).
  useEffect(() => {
    const card = cardRef.current;
    if (!visible || !card || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(card);
    return () => observer.disconnect();
  }, [visible]);

  if (!visible) return null;

  const install = async () => {
    if (environment === "browser" && canPrompt) {
      const outcome = await promptInstall();
      if (outcome === "accepted" || outcome === "dismissed") return;
    }
    setShowHelp(true);
  };

  return (
    <section
      ref={cardRef}
      aria-label="Get the app"
      data-get-app-card={inView ? "in-view" : "off-screen"}
      className={cn(
        "rounded-3xl border border-white/15 bg-brand-green-900 p-5 text-white md:hidden",
        className
      )}
    >
      <div className="flex items-center gap-4">
        <Image
          src="/icons/icon-192.png?v=20260924"
          alt=""
          width={56}
          height={56}
          unoptimized
          className="h-14 w-14 shrink-0 rounded-2xl"
        />
        <div className="min-w-0">
          <p className="font-display text-xl font-bold leading-tight">Get the app</p>
          <p className="mt-1 text-sm leading-5 text-white/75">
            Put VerifyMzansi on your phone. Free, no app store needed.
          </p>
        </div>
      </div>
      {/* Tinted, not filled: the page keeps its one main button (ledger group 66). */}
      <Button
        size="lg"
        variant="tinted"
        onClick={install}
        className="mt-4 h-12 w-full rounded-full text-base font-semibold text-brand-green-800 dark:bg-brand-green-100 dark:text-brand-green-800 dark:hover:bg-brand-green-200"
      >
        <Download className="h-5 w-5" aria-hidden="true" />
        Install app
      </Button>
      {showHelp ? (
        <InstallHelpDialog open environment={environment} onClose={() => setShowHelp(false)} />
      ) : null}
    </section>
  );
}

// Home shows the card under "Post in 3 steps" and /install is the full guide.
// The rest are tasks (posting, paying, ID checks) that should not be interrupted.
const FOOTER_CARD_HIDDEN_PREFIXES = [
  "/install",
  "/post",
  "/billing",
  "/pay-invoice",
  "/dsar",
  "/appeals",
  "/banned",
  "/error",
  "/organisation-invite",
  "/organisations",
];

export function isFooterGetAppCardAllowed(pathname: string | null): boolean {
  if (!pathname || pathname === "/") return false;
  return !FOOTER_CARD_HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/** The same card at the top of the footer, on the other public pages. */
export function FooterGetAppCard() {
  const pathname = usePathname();
  if (!isFooterGetAppCardAllowed(pathname)) return null;
  return (
    <div className="container-page relative pt-8 md:hidden">
      <GetAppCard />
    </div>
  );
}
