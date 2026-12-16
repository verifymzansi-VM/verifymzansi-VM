"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import { CONTACT_REVEAL_ACTION } from "@/lib/contact-reveal-action";
import { leaveFullscreen } from "@/lib/utils/fullscreen";
import {
  bringCheckIntoView,
  cancelCheck,
  challengeFailed,
  getChallengeSnapshot,
  setChallengeState,
  subscribe,
  supplyToken,
  tokenExpired,
} from "@/lib/contact/reveal-store";

/** How long a tap waits on the out-of-sight check before it is shown. */
export const CHECK_IN_VIEW_AFTER_MS = 4000;

/**
 * The page's one anti-spam check for showing private sellers' numbers. It runs
 * out of sight while a WhatsApp or Call button that needs it is on screen, so
 * a tap opens the chat or the dialer at once. Only when Cloudflare asks the
 * visitor to click, and only once they have tapped WhatsApp or Call, does the
 * check show itself, as a small card above everything (video mode included).
 * Before the tap it stays out of sight, so it never covers the page's buttons.
 *
 * If a tap has waited a few seconds with no answer, or the out-of-sight check
 * failed, the check starts again in plain view in that card: the visitor sees
 * it working instead of a long spinner, and can tick its box if it asks.
 */
export function ContactChallengeHost() {
  const { wanted, waiting, round, state, inView } = useSyncExternalStore(
    subscribe,
    getChallengeSnapshot,
    getChallengeSnapshot
  );
  // Leaving the page ends a waiting tap: its card must not follow the visitor.
  const pathname = usePathname();
  useEffect(() => cancelCheck, [pathname]);
  useEffect(() => {
    if (!waiting || inView) return;
    const timer = window.setTimeout(bringCheckIntoView, CHECK_IN_VIEW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, inView, round]);
  const interactive = wanted && (state === "interactive" || inView) && waiting;
  // A full-screen video hides everything outside it, this card included.
  useEffect(() => {
    if (interactive) leaveFullscreen();
  }, [interactive]);
  if (!wanted) return null;
  return (
    <div
      data-contact-challenge
      className={
        interactive
          ? "pointer-events-none fixed inset-x-0 bottom-0 z-[1000] flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          : "pointer-events-none fixed bottom-0 left-0 h-0 w-0 overflow-hidden"
      }
    >
      <div
        className={
          interactive
            ? // Clicks stay on even when an open sheet turns them off for the rest of the page.
              "pointer-events-auto relative rounded-2xl border border-border bg-card p-3 text-center text-card-foreground shadow-2xl"
            : undefined
        }
      >
        {interactive ? (
          <div className="mb-2 flex items-center gap-2 pl-1">
            <p className="text-sm font-medium">One quick check, then the number opens</p>
            <button
              type="button"
              onClick={cancelCheck}
              aria-label="Close the check"
              className="-mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <TurnstileWidget
          key={round}
          size="compact"
          appearance={inView ? "always" : "interaction-only"}
          action={CONTACT_REVEAL_ACTION}
          onInteractive={() => setChallengeState("interactive")}
          onSuccess={supplyToken}
          onExpire={tokenExpired}
          onError={challengeFailed}
          onUnavailable={challengeFailed}
        />
      </div>
    </div>
  );
}
