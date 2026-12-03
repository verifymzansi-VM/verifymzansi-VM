"use client";

import { createRoot } from "react-dom/client";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import { VIEWER_CHALLENGE_ACTION, VIEWER_CHECK_EVENT } from "@/lib/engagement";
import { ensureCsrfTokenReady, withCsrfHeaders } from "@/lib/utils/csrf-client";

/**
 * Gets this browser its signed view-and-like identifier (cookie `vmz_viewer`)
 * when the server asks for it (`needs_challenge`): one Turnstile check with the
 * site's own widget, shown only if Cloudflare needs the visitor to click
 * ("interaction-only", bottom corner), then /api/engagement/viewer. One check
 * at a time per page; after a failure no new check for 10 minutes, so a page
 * never loops. Resolves true when the browser now holds an identifier.
 *
 * Counting a view never shows the box (`interactive: false`): when Cloudflare
 * would need a click, that view is simply not counted, and it is not a failure,
 * so a later Like still gets its own check.
 */

export const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
/**
 * Above every overlay (the welcome dialog, the desktop post viewer, Video
 * mode): the check may need a click, and a covered check can never finish.
 */
export const CHALLENGE_Z_INDEX = 2147483647;
const CHALLENGE_TIMEOUT_MS = 60 * 1000;

// Kept for the browser tab, so a reload does not start a check that just
// failed again (the 10-minute back-off holds across page opens).
const FAILED_AT_KEY = "vmz:viewer-check-failed-at";

let pending: Promise<boolean> | null = null;
/** Whether the check in flight may show the box. */
let pendingInteractive = false;

function readFailedAt(): number {
  try {
    const value = Number(window.sessionStorage.getItem(FAILED_AT_KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return memoryFailedAt;
  }
}
let memoryFailedAt = 0;
function rememberFailure(at: number) {
  memoryFailedAt = at;
  try {
    window.sessionStorage.setItem(FAILED_AT_KEY, String(at));
  } catch {
    // Storage can be blocked; this page still remembers it.
  }
}

/** Test helper: forget a failed check (a reload keeps the tab's storage). */
export function resetViewerChallengeForTests({ keepStorage = false } = {}) {
  memoryFailedAt = 0;
  pending = null;
  if (keepStorage) return;
  try {
    window.sessionStorage.removeItem(FAILED_AT_KEY);
  } catch {
    // Nothing stored.
  }
}

export function obtainViewerIdentifier({ interactive = true } = {}): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const failedAt = Math.max(readFailedAt(), memoryFailedAt);
  const now = Date.now();
  if (now >= failedAt && now - failedAt < RETRY_AFTER_FAILURE_MS) return Promise.resolve(false);
  if (pending) {
    // A Like that finds a view's silent check running waits for it, then runs
    // its own check if the silent one gave up.
    return interactive && !pendingInteractive
      ? pending.then((ok) => ok || obtainViewerIdentifier())
      : pending;
  }
  pendingInteractive = interactive;
  pending = run(interactive)
    .then((result) => {
      if (result === false) rememberFailure(Date.now());
      return result === true;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** True with an identifier; "gave-up" when a silent check would have needed a click. */
async function run(interactive: boolean): Promise<boolean | "gave-up"> {
  const token = await challengeToken(interactive);
  if (token === "gave-up") return token;
  if (!token) return false;
  try {
    await ensureCsrfTokenReady();
    const response = await fetch("/api/engagement/viewer", {
      method: "POST",
      headers: withCsrfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ turnstile_token: token }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function challengeToken(interactive: boolean): Promise<string | null | "gave-up"> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    host.setAttribute("data-viewer-challenge", "");
    // Found by screen readers, and reached by Tab at the end of the page.
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", "Security check");
    // pointer-events: an open modal dialog switches pointer events off on the
    // page body; the check must stay clickable.
    host.style.cssText = `position:fixed;right:16px;bottom:16px;z-index:${CHALLENGE_Z_INDEX};pointer-events:auto;max-width:calc(100vw - 32px)`;
    document.body.appendChild(host);
    const root = createRoot(host);
    let done = false;
    // Only a check that asks the visitor to click is announced (the welcome
    // pop-up steps aside for it); an invisible pass changes nothing on screen.
    let shown = false;
    const announce = (isPending: boolean) =>
      window.dispatchEvent(new CustomEvent(VIEWER_CHECK_EVENT, { detail: { pending: isPending } }));
    const needsClick = () => {
      if (done || shown) return;
      if (!interactive) {
        finish("gave-up");
        return;
      }
      shown = true;
      announce(true);
    };
    const finish = (token: string | null | "gave-up") => {
      if (done) return;
      done = true;
      // A silent check that gives up hides at once: the box never appears.
      if (token === "gave-up") host.hidden = true;
      if (shown) announce(false);
      window.clearTimeout(timer);
      // Unmount after the widget's own callback has returned.
      window.setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
      resolve(token);
    };
    const timer = window.setTimeout(() => finish(null), CHALLENGE_TIMEOUT_MS);
    root.render(
      <TurnstileWidget
        appearance="interaction-only"
        action={VIEWER_CHALLENGE_ACTION}
        size="compact"
        onSuccess={(token) => finish(token)}
        onInteractive={needsClick}
        onError={() => finish(null)}
        onUnavailable={() => finish(null)}
      />
    );
  });
}
