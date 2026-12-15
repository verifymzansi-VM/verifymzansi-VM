"use client";

import { useSyncExternalStore } from "react";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import { CONTACT_REVEAL_ACTION } from "@/lib/contact-reveal-action";
import {
  challengeFailed,
  getChallengeSnapshot,
  setChallengeState,
  subscribe,
  supplyToken,
  tokenExpired,
} from "@/lib/contact/reveal-store";

/**
 * The page's one anti-spam check for showing private sellers' numbers. It runs
 * out of sight while a WhatsApp or Call button that needs it is on screen, so
 * a tap opens the chat or the dialer at once. Only when Cloudflare asks the
 * visitor to click, and only once they have tapped WhatsApp or Call, does the
 * check show itself, as a small card above everything (video mode included).
 * Before the tap it stays out of sight, so it never covers the page's buttons.
 */
export function ContactChallengeHost() {
  const { wanted, waiting, round, state } = useSyncExternalStore(
    subscribe,
    getChallengeSnapshot,
    getChallengeSnapshot
  );
  if (!wanted) return null;
  const interactive = state === "interactive" && waiting;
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
              "pointer-events-auto rounded-2xl border border-border bg-card p-3 text-center text-card-foreground shadow-2xl"
            : undefined
        }
      >
        {interactive ? (
          <p className="mb-2 text-sm font-medium">One quick check, then the number opens</p>
        ) : null}
        <TurnstileWidget
          key={round}
          size="compact"
          appearance="interaction-only"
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
