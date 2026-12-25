"use client";

import type { ReactNode } from "react";

/** Brings the consent box into view and gives it the keyboard, without ticking it. */
function showConsent(id: string) {
  const box = document.getElementById(id);
  if (!box) return;
  box.focus({ preventScroll: true });
  box.scrollIntoView?.({ block: "center" });
}

/**
 * The end of a checkout card: the consent box and notices, the main button, then
 * the smaller links. On phones only the main button, its error and what is still
 * needed stay pinned to the bottom of the screen; everything else scrolls with
 * the order, so nothing covers the slots or the consent box.
 */
export function CheckoutActions({
  notes,
  error,
  action,
  missingConsentId,
  pinned = true,
  children,
}: {
  /** Consent and notices, above the button. */
  notes: ReactNode;
  error: ReactNode;
  /** The main button; null when there is nothing to press. */
  action: ReactNode;
  /** The consent box's id while its tick is the one thing still missing. */
  missingConsentId?: string | null;
  /** False when the order cannot go on (the notes say why). */
  pinned?: boolean;
  /** Below the button: other ways to pay, the way back, small print. */
  children: ReactNode;
}) {
  return (
    <div className="contents sm:flex sm:flex-col sm:gap-3 sm:px-7 sm:pb-7 sm:pt-5 lg:col-start-1 lg:row-start-2 lg:pt-6">
      <div className="flex flex-col gap-3 px-5 pt-3 empty:hidden sm:p-0">{notes}</div>
      {error || action ? (
        <div
          data-testid="checkout-pay-bar"
          className={`flex flex-col gap-2 px-5 sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none ${
            pinned
              ? "sticky bottom-0 z-10 mt-4 border-t border-border/60 bg-card/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:mt-0"
              : "pt-3"
          }`}
        >
          {error}
          {missingConsentId ? (
            <button
              type="button"
              onClick={() => showConsent(missingConsentId)}
              className="min-h-6 rounded-sm text-center text-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Tick the consent box to continue
            </button>
          ) : null}
          {action}
        </div>
      ) : null}
      <div className="flex flex-col gap-1 px-5 pb-4 pt-1 sm:gap-3 sm:p-0">{children}</div>
    </div>
  );
}
