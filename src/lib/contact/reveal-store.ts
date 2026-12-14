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

/** A Turnstile token lives five minutes; one older than this is not sent. */
const TOKEN_MAX_AGE_MS = 4 * 60_000;

const revealed = new Map<string, RevealedNumbers>();
const inFlight = new Map<string, Promise<RevealedNumbers>>();
let token: { value: string; at: number } | null = null;
let tokenWaiters: Array<{ resolve: (value: string) => void; reject: (error: Error) => void }> = [];
let armed = 0;
let challengeState: ChallengeState = "idle";
let challengeError: string | null = null;
/** Changes whenever the host should start a new check (a token was used, or a retry). */
let challengeRound = 0;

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

/** The check could not run: every waiting tap gets the message. */
export function challengeFailed(message: string) {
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
    // A failed check starts again for this tap.
    if (challengeState === "failed") {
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
  emit();
}
