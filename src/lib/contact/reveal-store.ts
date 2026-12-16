"use client";

import { withCsrfHeaders } from "@/lib/utils/csrf-client";

/**
 * One place in the page that knows a private seller's numbers once they are
 * fetched, and keeps a fresh anti-spam token ready, so every WhatsApp or Call
 * button for a post (side icon, bottom bar, contact card) opens the chat or
 * the dialer on the first tap.
 *
 * The token comes from one hidden Turnstile check (ContactChallengeHost),
 * which runs only while some button on screen may need it ("armed"), or a
 * tap is waiting. A token is used once; the host then fetches the next one.
 * Numbers live in memory only, for this page visit.
 */

export type RevealTarget = { targetType: "listing" | "business" | "promotion"; targetId: string };
export type RevealedNumbers = { phone: string | null; whatsapp: string | null };
export type ChallengeState = "idle" | "working" | "interactive" | "failed";

/** The visitor closed the check card: the tap ends quietly, with no error. */
export class CheckCancelled extends Error {
  constructor() {
    super("The check was closed.");
    this.name = "CheckCancelled";
  }
}

/** A Turnstile token lives five minutes; one older than this is not sent. */
const TOKEN_MAX_AGE_MS = 4 * 60_000;

/**
 * What a waiting tap sees when the check fails. Cloudflare's own codes
 * ("300010") mean nothing to a visitor, so they are never shown.
 */
export const CHECK_FAILED_MESSAGE =
  "We couldn't finish the quick security check. Tap Try again, or try another browser.";

const revealed = new Map<string, RevealedNumbers>();
const inFlight = new Map<string, Promise<RevealedNumbers>>();
let token: { value: string; at: number } | null = null;
let tokenWaiters: Array<{ resolve: (value: string) => void; reject: (error: Error) => void }> = [];
let armed = 0;
let challengeState: ChallengeState = "idle";
let challengeError: string | null = null;
/** Changes whenever the host should start a new check (a token was used, or a retry). */
let challengeRound = 0;
/**
 * A tap is waiting and the out-of-sight check is slow or failed: run
 * Cloudflare's check in plain view instead, where the visitor can see it
 * working and tick its box if it asks. Ends with the next token.
 */
let checkInView = false;

const listeners = new Set<() => void>();
let snapshot = makeSnapshot();
function makeSnapshot() {
  return {
    state: challengeState,
    error: challengeError,
    round: challengeRound,
    wanted: armed > 0 || tokenWaiters.length > 0,
    /** A tap is waiting for the check: only then may it ask the visitor to click. */
    waiting: tokenWaiters.length > 0,
    /** Show Cloudflare's own check in the card (a tap is waiting on a slow or failed check). */
    inView: checkInView && tokenWaiters.length > 0,
    revealedCount: revealed.size,
  };
}
function emit() {
  snapshot = makeSnapshot();
  for (const listener of listeners) listener();
}
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const revealKey = (target: RevealTarget) => `${target.targetType}:${target.targetId}`;

export function getRevealed(key: string): RevealedNumbers | null {
  return revealed.get(key) ?? null;
}

/** What the host shows: a stable object between changes (for useSyncExternalStore). */
export function getChallengeSnapshot() {
  return snapshot;
}

/** A button that may need a token is on screen: keep one ready. Returns the release. */
export function arm(): () => void {
  armed += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    armed -= 1;
    emit();
  };
}

/** Called by the host with each new token. */
export function supplyToken(value: string) {
  challengeError = null;
  challengeState = "idle";
  checkInView = false;
  const waiter = tokenWaiters.shift();
  if (waiter) {
    // Used at once: start the next check for any later tap.
    challengeRound += 1;
    emit();
    waiter.resolve(value);
    return;
  }
  token = { value, at: Date.now() };
  emit();
}

export function tokenExpired() {
  token = null;
  emit();
}

export function setChallengeState(state: ChallengeState) {
  if (challengeState === state) return;
  challengeState = state;
  emit();
}

/**
 * The waiting tap has waited long enough for the out-of-sight check: start
 * it again in plain view. Nothing to do when no tap waits, or it is in view.
 */
export function bringCheckIntoView() {
  if (checkInView || tokenWaiters.length === 0) return;
  checkInView = true;
  token = null;
  challengeState = "working";
  challengeError = null;
  challengeRound += 1;
  emit();
}

/**
 * The visitor closed the check card (or left the page while it showed): the
 * waiting taps end quietly, and the next check starts out of sight again.
 */
export function cancelCheck() {
  if (tokenWaiters.length === 0) return;
  const waiters = tokenWaiters;
  tokenWaiters = [];
  checkInView = false;
  token = null;
  challengeState = "idle";
  challengeError = null;
  challengeRound += 1;
  emit();
  for (const waiter of waiters) waiter.reject(new CheckCancelled());
}

/** Visitor-facing words for a failed check: a plain sentence, never a code. */
function checkFailureText(message: string): string {
  return /^[A-Z][^0-9]*[.!]$/.test(message.trim()) ? message : CHECK_FAILED_MESSAGE;
}

/**
 * The check could not run. A tap waiting on the out-of-sight check gets one
 * more go in plain view (Cloudflare says these failures may be retried);
 * after that, every waiting tap gets the message.
 */
export function challengeFailed(message: string) {
  if (tokenWaiters.length > 0 && !checkInView) {
    bringCheckIntoView();
    return;
  }
  message = checkFailureText(message);
  checkInView = false;
  token = null;
  challengeState = "failed";
  challengeError = message;
  const waiters = tokenWaiters;
  tokenWaiters = [];
  emit();
  for (const waiter of waiters) waiter.reject(new Error(message));
}

function takeToken(): Promise<string> {
  if (token && Date.now() - token.at < TOKEN_MAX_AGE_MS) {
    const value = token.value;
    token = null;
    challengeRound += 1;
    emit();
    return Promise.resolve(value);
  }
  token = null;
  return new Promise((resolve, reject) => {
    tokenWaiters.push({ resolve, reject });
    // A failed check starts again for this tap, in view at once: the
    // out-of-sight check has just failed for this visitor.
    if (challengeState === "failed") {
      checkInView = true;
      challengeState = "working";
      challengeError = null;
      challengeRound += 1;
    }
    emit();
  });
}

/** The numbers for a post: from memory, or fetched once behind the check. */
export function revealNumbers(target: RevealTarget): Promise<RevealedNumbers> {
  const key = revealKey(target);
  const known = revealed.get(key);
  if (known) return Promise.resolve(known);
  const running = inFlight.get(key);
  if (running) return running;
  const request = (async () => {
    const turnstileToken = await takeToken();
    const res = await fetch("/api/contact/reveal", {
      method: "POST",
      headers: withCsrfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ...target, turnstileToken }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      phone?: string | null;
      whatsapp?: string | null;
      error?: string;
    };
    // 400 is the server turning the check's answer down: say so plainly.
    if (res.status === 400) throw new Error(CHECK_FAILED_MESSAGE);
    if (!res.ok) throw new Error(data.error ?? "Couldn't get the number. Try again.");
    const numbers = { phone: data.phone ?? null, whatsapp: data.whatsapp ?? null };
    revealed.set(key, numbers);
    emit();
    return numbers;
  })();
  inFlight.set(key, request);
  void request.then(
    () => inFlight.delete(key),
    () => inFlight.delete(key)
  );
  return request;
}

/** Tests only: start from an empty page. */
export function resetRevealStoreForTests() {
  revealed.clear();
  inFlight.clear();
  token = null;
  tokenWaiters = [];
  armed = 0;
  challengeState = "idle";
  challengeError = null;
  challengeRound = 0;
  checkInView = false;
  emit();
}
