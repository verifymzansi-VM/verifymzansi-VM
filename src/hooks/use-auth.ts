"use client";

import { useEffect, useCallback } from "react";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { useAuthStore } from "@/stores/auth-store";
import { readAccountVerificationStatus } from "@/lib/account/compat";
import { hasAuthSessionCookie } from "@/lib/supabase/auth-session-cookie";
import { createLogger } from "@/lib/utils/logger";
import {
  foundationSessionDisplayName,
  foundationSessionRole,
  isStaffRole,
} from "@/lib/auth/session-display";
import { toast } from "@/hooks/use-toast";
import {
  MEMBER_TWO_STEP_PATH,
  isLeavingPage,
  memberTwoStepHref,
  type MemberSecondStep,
} from "@/lib/foundation/auth-navigation";
import type { AuthChangeEvent, Session, SupabaseClient } from "@supabase/supabase-js";

const log = createLogger("useAuth");

/** Pages that ask for the code themselves: the two-step pages, and the reset
 * page a member opened from their email (it asks when they save). */
const OWN_CODE_PATHS = [MEMBER_TWO_STEP_PATH, "/staff/two-step", "/reset-password"];

function secondStepOf(error: unknown): MemberSecondStep | null {
  if (!error || typeof error !== "object" || !("secondStep" in error)) return null;
  const step = (error as { secondStep: unknown }).secondStep;
  return step === "code" || step === "setup" ? step : null;
}

const SECOND_STEP_PROMPT_KEY = "vm-second-step-prompted";

/**
 * After a sign-in that still owes the second step (every account with an
 * authenticator app, so every staff account), opens the two-step page once,
 * returning here afterwards. Once per sign-in (`signIn` names it): a member
 * who leaves the two-step page sees the signed-out header and is not sent
 * back on every page. Returns whether it navigated.
 */
function openSecondStepOnce(step: MemberSecondStep, signIn: string): boolean {
  // Already on its way to another page (for example the organisation console
  // after accepting an invitation): that page's own check sends the member
  // to the two-step page and back there. Sending them now would come back to
  // the page being left instead.
  if (isLeavingPage()) return true;
  if (OWN_CODE_PATHS.some((path) => window.location.pathname.startsWith(path))) return false;
  try {
    if (window.sessionStorage.getItem(SECOND_STEP_PROMPT_KEY) === signIn) return false;
    window.sessionStorage.setItem(SECOND_STEP_PROMPT_KEY, signIn);
  } catch {
    // Without storage it cannot tell a repeat: keep the signed-out header.
    return false;
  }
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.assign(memberTwoStepHref(step, here));
  return true;
}

/**
 * The Supabase browser client pulls in ~177 KB (uncompressed) of auth,
 * PostgREST, and realtime code. Most page views are anonymous visitors on
 * public pages, so the client bundle is loaded on demand instead of eagerly:
 * visitors without a Supabase session cookie skip the download entirely.
 */
let supabaseClientPromise: Promise<SupabaseClient> | null = null;
// All hook consumers write to the same store. A newer session lookup or
// sign-out must invalidate older requests across consumers, not only one hook.
let authRequestVersion = 0;
// Module-level deduplication so multiple useAuth() consumers mounted on the
// same page share a single auth/profile/verification fetch and a single
// Supabase onAuthStateChange listener.
let inFlightAuthFetch: Promise<void> | null = null;
let authListenerConsumers = 0;
let sharedAuthUnsubscribe: (() => void) | null = null;
let sharedListenerGeneration = 0;

function getSupabaseClient(): Promise<SupabaseClient> {
  if (!supabaseClientPromise) {
    supabaseClientPromise = import("@/lib/foundation/restored-browser-client")
      .then((mod) => mod.getRestoredFoundationBrowserClient())
      .catch((err) => {
        // Reset so the next attempt retries the download (transient network
        // failure or a chunk mismatch after a deploy) instead of latching
        // onto a permanently rejected promise.
        supabaseClientPromise = null;
        throw err;
      });
  }
  return supabaseClientPromise;
}

/**
 * Cheap pre-flight check for a persisted auth session. Anonymous visitors get
 * a signed-out state immediately without paying for the Supabase bundle or a
 * network round-trip. Signed-in flows always navigate to a fresh page (the
 * App Router template remounts page components), so the cookie is re-checked
 * on every navigation.
 */
export function hasBrowserAuthSession(): boolean {
  if (typeof document === "undefined") {
    return true;
  }

  const cookieNames = document.cookie.split(";").map((entry) => entry.split("=", 1)[0].trim());
  return hasAuthSessionCookie(cookieNames);
}

/**
 * Signs the browser session out and clears every piece of client state tied
 * to the account (auth store, notification store, phone-gate cookie) before a
 * hard navigation home. Every sign-out control must go through this so a
 * failed sign-out never looks successful and a successful one never leaves
 * the previous account's data in memory. Resolves `false` (after showing a
 * toast) when the provider rejects the sign-out; the session is kept intact.
 */
export async function signOutBrowserSession(): Promise<boolean> {
  try {
    const supabase = await getSupabaseClient();
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  } catch (err) {
    log.error("Sign-out failed", { error: err instanceof Error ? err.message : String(err) });
    toast({
      title: "Could not sign out",
      description: "Please try again.",
      variant: "destructive",
    });
    return false;
  }
  await clearClientAccountState();
  window.location.assign(new URL("/", window.location.origin).toString());
  return true;
}

/**
 * Drops every piece of in-memory/client state tied to the current account
 * (auth store, notification store, phone-gate cookie). Call this whenever the
 * account's session ends — sign-out, account deletion — before navigating
 * away, so the previous account's data can never be shown to the next user.
 */
export async function clearClientAccountState(): Promise<void> {
  authRequestVersion += 1;
  inFlightAuthFetch = null;
  useAuthStore.getState().reset();
  // Clear notification store to prevent cross-account data leak
  const { clearAll: clearNotifications } = (
    await import("@/stores/notification-store")
  ).useNotificationStore.getState();
  clearNotifications();
  // Clear the retired phone-gate cookie in case an older session left it.
  document.cookie = "x-phone-ok=; path=/; max-age=0";
}

async function fetchAuthUserShared(options?: { force?: boolean }): Promise<void> {
  const store = useAuthStore.getState();

  if (!options?.force) {
    if (inFlightAuthFetch) return inFlightAuthFetch;
    if (store.user) return;
  }

  const requestVersion = ++authRequestVersion;
  const isCurrentRequest = () => requestVersion === authRequestVersion;

  // Anonymous fast path: no persisted session cookie means no user, so
  // skip loading the Supabase bundle and the network round-trip.
  if (!hasBrowserAuthSession()) {
    inFlightAuthFetch = null;
    store.reset();
    store.setLoading(false);
    return;
  }

  store.setLoading(true);
  const run = (async () => {
    let signIn = "";
    try {
      const supabase = await getSupabaseClient();
      if (!isCurrentRequest()) return;
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();
      if (!isCurrentRequest()) return;

      if (!authUser) {
        useAuthStore.getState().reset();
        return;
      }
      // The token is aal1 while the account has a verified authenticator
      // app: every account read would be refused (second_step_required),
      // so ask nothing until the two-step page raises the session. Right
      // after signing in, open that page instead of looking signed out.
      signIn = `${authUser.id}:${authUser.last_sign_in_at ?? ""}`;
      const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!isCurrentRequest()) return;
      if (
        level?.currentLevel === "aal1" &&
        (authUser.factors ?? []).some((factor) => factor.status === "verified")
      ) {
        if (!openSecondStepOnce("code", signIn)) useAuthStore.getState().reset();
        return;
      }

      const [
        { fetchFoundationAccountSession },
        { restoredAccountProfile },
        { readFoundationVerificationStatus },
      ] = await Promise.all([
        import("@/lib/foundation/account-session-client"),
        import("@/lib/foundation/restored-profile"),
        import("@/lib/foundation/verification-runtime-client"),
      ]);
      const [account, verification] = await Promise.all([
        fetchFoundationAccountSession(),
        readFoundationVerificationStatus(supabase),
      ]);
      if (!isCurrentRequest()) return;
      if (!account || account.account_id !== authUser.id) {
        useAuthStore.getState().reset();
        return;
      }
      const nextProfile = restoredAccountProfile(account, authUser, verification);
      const latest = useAuthStore.getState();
      // The header's "Get verified" or ID reviewed badge reads this: the same
      // trust level the dashboard works out from the same verification facts.
      latest.setTrustLevel(
        computeTrustLevel(
          nextProfile.account_verification_status,
          undefined,
          nextProfile.account_status,
          { strikes: nextProfile.strikes ?? 0, legalHold: nextProfile.legal_hold ?? false }
        )
      );
      latest.setUser({
        id: account.account_id,
        email: account.email ?? "",
        displayName: foundationSessionDisplayName(
          nextProfile.display_name,
          authUser.user_metadata,
          account.email ?? authUser.email
        ),
        role: foundationSessionRole(account.staff),
      });
      latest.setProfile(nextProfile);
    } catch (err) {
      if (!isCurrentRequest()) return;
      // The account read asks for the second sign-in step (for example an
      // organisation administrator who must set up an authenticator app).
      const step = secondStepOf(err);
      if (step) {
        if (!openSecondStepOnce(step, signIn)) useAuthStore.getState().reset();
        return;
      }
      log.error("Failed to fetch user", {
        error: err instanceof Error ? err.message : String(err),
      });
      useAuthStore.getState().reset();
    } finally {
      if (isCurrentRequest()) {
        inFlightAuthFetch = null;
        useAuthStore.getState().setLoading(false);
      }
    }
  })();

  inFlightAuthFetch = run;
  return run;
}

/**
 * Hook providing current auth user, profile, role, and loading state.
 * Automatically syncs with Supabase auth state.
 */
export function useAuth() {
  const { user, profile, trustLevel, isLoading } = useAuthStore();

  useEffect(() => {
    void fetchAuthUserShared();

    // Anonymous visitors have no session to observe — skip the Supabase
    // bundle download and auth-state subscription entirely.
    if (!hasBrowserAuthSession()) {
      return;
    }

    authListenerConsumers += 1;
    if (authListenerConsumers === 1) {
      const generation = ++sharedListenerGeneration;
      // Subscribe once across all mounted useAuth() consumers (session refresh,
      // sign-out in other tabs, etc.).
      void getSupabaseClient()
        .then((supabase) => {
          if (generation !== sharedListenerGeneration || authListenerConsumers === 0) return;
          const { data } = supabase.auth.onAuthStateChange(
            (event: AuthChangeEvent, session: Session | null) => {
              // Initial mount already triggered fetchAuthUserShared(); ignoring
              // INITIAL_SESSION eliminates a guaranteed duplicate auth cascade.
              if (event === "INITIAL_SESSION") return;
              if (session?.user) {
                void fetchAuthUserShared({ force: true });
              } else {
                // If user was previously authenticated and session was lost, reset store.
                // Don't redirect here — let signOut() or middleware handle navigation
                // to avoid race conditions with the explicit signOut callback.
                authRequestVersion += 1;
                inFlightAuthFetch = null;
                useAuthStore.getState().reset();
              }
            }
          );
          sharedAuthUnsubscribe = () => data.subscription.unsubscribe();
        })
        .catch((err: unknown) => {
          if (generation !== sharedListenerGeneration) return;
          log.warn("Failed to subscribe to auth state", {
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }

    return () => {
      authListenerConsumers = Math.max(0, authListenerConsumers - 1);
      if (authListenerConsumers === 0) {
        sharedListenerGeneration += 1;
        sharedAuthUnsubscribe?.();
        sharedAuthUnsubscribe = null;
      }
    };
  }, []);

  const signOut = useCallback(() => signOutBrowserSession(), []);
  const refresh = useCallback(() => fetchAuthUserShared({ force: true }), []);

  const isAuthenticated = !!user;
  const isAdmin = user?.role === "admin";
  const isModerator = user?.role === "moderator" || isAdmin;
  // Any staff role, including governors. A UI hint only: staff pages and
  // commands check role and two-step on the server.
  const isStaff = isStaffRole(user?.role);
  const isVerified = readAccountVerificationStatus(profile) === "verified";

  return {
    user,
    profile,
    trustLevel,
    isLoading,
    isAuthenticated,
    isAdmin,
    isModerator,
    isStaff,
    isVerified,
    signOut,
    refresh,
  };
}
