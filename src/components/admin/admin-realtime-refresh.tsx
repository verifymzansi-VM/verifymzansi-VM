"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/hooks/use-realtime";
import { askRefreshCheck, type RefreshAnswer } from "@/lib/admin/refresh-check";
import { watchUnsavedWork, type UnsavedWork } from "@/lib/admin/unsaved-work";
import type { StaffRole } from "@/types/enums";
import { STAFF_MFA_PATH } from "@/lib/auth/staff-mfa";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";

const REFRESH_DEBOUNCE_MS = 400;
/**
 * With many staff online, every refresh re-runs the layout and page reads for
 * each of them. Events arriving faster than this are merged into one refresh.
 */
const MIN_REFRESH_INTERVAL_MS = 10_000;
const FALLBACK_REFRESH_MS = 120_000;
const FOCUS_REFRESH_STALE_MS = 30_000;
/** An answer older than this (a slow connection, a computer that slept) is
 * asked for again: the code may have run out since. */
const ANSWER_VALID_MS = 15_000;
/** While a session is being renewed one answer may wrongly say signed out, so
 * it counts only when a second one, this much later, says the same. */
const ASK_AGAIN_MS = 3_000;

type RealtimePayload = Record<string, unknown> & {
  new?: Record<string, unknown> | null;
};

type Paused = {
  /** The page it is about, as this component knows it. */
  page: string;
  /** The same page's address, to come back to. */
  address: string;
  why: "waiting" | Extract<RefreshAnswer, "confirm">;
};

const currentAddress = () => window.location.pathname + window.location.search;

/**
 * Signed out, no longer staff or in another role. Dialogs and menus are drawn
 * outside the page's own part of the document, so all of it is hidden at once.
 * A full load then lets the server decide where the person goes, and drops
 * every page and photo this one kept in memory; replacing the entry keeps the
 * Back button from returning to it.
 */
function leave() {
  document.body.hidden = true;
  window.location.replace(currentAddress());
}

/**
 * Keeps an open admin page current. Live events come from the viewer's own
 * staff notifications only: the queue tables are deliberately not in the
 * realtime publication, so their rows (ID checks, data requests) are never
 * broadcast. Everything else is caught by the focus and fallback refreshes.
 *
 * Nobody asked for these refreshes, so they never take the page away. A page
 * whose code has run out sends the person to the two-step page while it
 * renders, so the server is asked first (askRefreshCheck): the page refreshes
 * only when it would open, and otherwise stays as it is with a message. It
 * also waits while the person has a dialog open or a changed field, because
 * new data can remove the item or rebuild the form they are working in. The
 * page and the database still check every refresh in full.
 *
 * Ended staff access is the exception: nothing here may stay on screen, so
 * everything is hidden and the page is loaded again in full (leave).
 */
export function AdminRealtimeRefresh({
  userId,
  staffRole,
}: {
  userId: string;
  staffRole: StaffRole;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const page = `${pathname}?${search}`;
  const [lastPause, setPaused] = useState<Paused | null>(null);
  // Opening another page is checked by the server, so an old message goes.
  if (lastPause && lastPause.page !== page) setPaused(null);
  const paused = lastPause?.page === page ? lastPause : null;
  const [ended, setEnded] = useState(false);

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRefreshAtRef = useRef(0);
  const askingRef = useRef(false);
  const openRef = useRef(false);
  const workRef = useRef<UnsavedWork | null>(null);
  const pageRef = useRef(page);
  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  useEffect(() => {
    const work = watchUnsavedWork(document);
    workRef.current = work;
    openRef.current = true;
    return () => {
      openRef.current = false;
      work.stop();
    };
  }, []);

  const refresh = useCallback(async () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (askingRef.current) return;
    askingRef.current = true;
    let askedAt = Date.now();
    lastRefreshAtRef.current = askedAt;
    const address = currentAddress();
    let answer = await askRefreshCheck(window.location.pathname, staffRole);
    if (answer === "signed-out") {
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
      if (!openRef.current) return;
      askedAt = Date.now();
      answer = await askRefreshCheck(window.location.pathname, staffRole);
    }
    askingRef.current = false;
    // The person has left the admin pages meanwhile.
    if (!openRef.current) return;
    // True on every admin page, and however late the answer comes.
    if (answer === "signed-out" || answer === "no-access") {
      setEnded(true);
      leave();
      return;
    }
    if (currentAddress() !== address || Date.now() - askedAt > ANSWER_VALID_MS) return;
    if (answer === "skip") return;
    if (answer !== "refresh") {
      setPaused({ page: pageRef.current, address, why: answer });
      return;
    }
    const work = workRef.current?.now();
    setPaused(work === "changed" ? { page: pageRef.current, address, why: "waiting" } : null);
    if (!work) startTransition(() => router.refresh());
  }, [router, staffRole]);

  const scheduleRefresh = () => {
    // One refresh is already due: this event will be included in it.
    if (timeoutRef.current) return;
    const wait = Math.max(
      REFRESH_DEBOUNCE_MS,
      lastRefreshAtRef.current + MIN_REFRESH_INTERVAL_MS - Date.now()
    );
    timeoutRef.current = setTimeout(refresh, wait);
  };

  useEffect(() => {
    // The page is on its way out: nothing more is asked for.
    if (ended) return;
    lastRefreshAtRef.current = Date.now();
    // Recover missed events without reloading every admin query on every focus.
    const refreshIfStale = (minAgeMs: number) => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastRefreshAtRef.current >= minAgeMs
      ) {
        void refresh();
      }
    };
    const refreshOnFocus = () => refreshIfStale(FOCUS_REFRESH_STALE_MS);
    const interval = setInterval(() => refreshIfStale(FALLBACK_REFRESH_MS), FALLBACK_REFRESH_MS);
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [refresh, ended]);

  // Filtered to the viewer, so the server checks only their rows, not every user's.
  useRealtime({
    table: "notifications",
    event: "INSERT",
    filterColumn: "user_id",
    filterValue: userId,
    enabled: !ended,
    onEvent: (payload) => {
      const href = (payload as RealtimePayload).new?.href;
      if (typeof href === "string" && href.startsWith("/admin")) {
        scheduleRefresh();
      }
    },
  });

  // The person says their changes are done with (saved, or not needed).
  const updateNow = () => {
    workRef.current?.accept();
    // The button goes once the page updates; the keyboard stays on the page.
    document.getElementById("main-content")?.focus({ preventScroll: true });
    void refresh();
  };

  // Always in the page, so screen readers announce a message when it appears;
  // aria-live keeps that true while a dialog covers the page.
  // It sticks to the bottom of the window and ends the page, so it never
  // hides the last of the content.
  return (
    <div role="status" aria-live="polite" className="sticky bottom-0 z-30">
      {paused && <PausedMessage {...paused} onUpdateNow={updateNow} />}
    </div>
  );
}

const MESSAGE =
  "flex flex-col gap-3 border-t bg-background px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] sm:flex-row sm:items-center sm:justify-between lg:px-6";

function PausedMessage({ address, why, onUpdateNow }: Paused & { onUpdateNow: () => void }) {
  if (why === "waiting")
    return (
      <div className={MESSAGE}>
        <p className="text-sm">
          This page is waiting to update because something on it was changed. Updating may clear
          changes that are not saved.
        </p>
        <Button type="button" variant="outline" className="h-11 shrink-0" onClick={onUpdateNow}>
          Update now
        </Button>
      </div>
    );
  return (
    <div className={MESSAGE}>
      <p className="text-sm">
        This page has stopped updating. Enter a new code from your authenticator app to see the
        latest. Anything typed here is not kept when you go.
      </p>
      <Button asChild className="h-11 shrink-0">
        <Link href={staffVerifyHref(`${STAFF_MFA_PATH}?confirm=1`, address)} prefetch={false}>
          Confirm to see this
        </Link>
      </Button>
    </div>
  );
}
