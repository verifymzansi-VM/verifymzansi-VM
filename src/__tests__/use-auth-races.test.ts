import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import type * as AuthNavigation from "@/lib/foundation/auth-navigation";

const {
  getUser,
  onAuthStateChange,
  getAuthenticatorAssuranceLevel,
  fetchFoundationAccountSession,
  readFoundationVerificationStatus,
} = vi.hoisted(() => ({
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  getAuthenticatorAssuranceLevel: vi.fn(),
  fetchFoundationAccountSession: vi.fn(),
  readFoundationVerificationStatus: vi.fn(),
}));
vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({
    auth: { getUser, onAuthStateChange, mfa: { getAuthenticatorAssuranceLevel } },
  }),
}));
vi.mock("@/lib/foundation/account-session-client", () => ({ fetchFoundationAccountSession }));
const { isLeavingPage } = vi.hoisted(() => ({ isLeavingPage: vi.fn(() => false) }));
vi.mock("@/lib/foundation/auth-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthNavigation>()),
  isLeavingPage,
}));
vi.mock("@/lib/foundation/verification-runtime-client", () => ({
  readFoundationVerificationStatus,
}));
vi.mock("@/lib/foundation/restored-profile", () => ({
  restoredAccountProfile: (account: { account_id: string }) => ({
    user_id: account.account_id,
    display_name: account.account_id,
    // The account "verified" stands for one whose ID, phone and place are checked.
    account_verification_status: account.account_id === "verified" ? "verified" : "incomplete",
    account_status: "active",
    strikes: 0,
    legal_hold: false,
  }),
}));

import { useAuth } from "@/hooks/use-auth";
import { useAuthStore } from "@/stores/auth-store";

type Account = { account_id: string; email: string; staff: null };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const user = (id: string) => ({
  id,
  email: `${id}@example.com`,
  user_metadata: {},
  app_metadata: {},
});
const account = (id: string): Account => ({
  account_id: id,
  email: `${id}@example.com`,
  staff: null,
});

describe("auth session request races", () => {
  let authChanged: (event: AuthChangeEvent, session: Session | null) => void;
  beforeEach(() => {
    vi.clearAllMocks();
    getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal1" },
    });
    readFoundationVerificationStatus.mockResolvedValue({});
    useAuthStore.getState().reset();
    document.cookie = "sb-projectref-auth-token=session; path=/";
    onAuthStateChange.mockImplementation((callback) => {
      authChanged = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
  });

  it("gives a verified member the ID reviewed trust level the header reads", async () => {
    getUser.mockResolvedValue({ data: { user: user("verified") } });
    fetchFoundationAccountSession.mockResolvedValue(account("verified"));
    renderHook(() => useAuth());
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe("verified"));
    expect(useAuthStore.getState().trustLevel).toBe(3);
  });

  it("cannot restore a user when an earlier lookup completes after sign-out", async () => {
    const lookup = deferred<{ data: { user: ReturnType<typeof user> } }>();
    getUser.mockReturnValue(lookup.promise);
    renderHook(() => useAuth());
    await waitFor(() => expect(getUser).toHaveBeenCalled());
    await act(async () => {
      authChanged("SIGNED_OUT", null);
      lookup.resolve({ data: { user: user("old") } });
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(fetchFoundationAccountSession).not.toHaveBeenCalled();
  });

  it("discards a pending account after the session ends", async () => {
    const pending = deferred<Account>();
    getUser.mockResolvedValue({ data: { user: user("old") } });
    fetchFoundationAccountSession.mockReturnValue(pending.promise);
    renderHook(() => useAuth());
    await waitFor(() => expect(fetchFoundationAccountSession).toHaveBeenCalled());
    await act(async () => {
      authChanged("SIGNED_OUT", null);
      pending.resolve(account("old"));
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().profile).toBeNull();
  });

  it("keeps the new account profile when an older account request finishes last", async () => {
    const oldAccount = deferred<Account>();
    getUser
      .mockResolvedValueOnce({ data: { user: user("old") } })
      .mockResolvedValueOnce({ data: { user: user("new") } });
    fetchFoundationAccountSession
      .mockReturnValueOnce(oldAccount.promise)
      .mockResolvedValueOnce(account("new"));
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(fetchFoundationAccountSession).toHaveBeenCalledTimes(1));
    await act(async () => {
      await result.current.refresh();
    });
    await act(async () => {
      oldAccount.resolve(account("old"));
    });
    expect(useAuthStore.getState().user?.id).toBe("new");
    expect(useAuthStore.getState().profile).toMatchObject({ user_id: "new", display_name: "new" });
  });

  describe("a session that owes the second sign-in step", () => {
    const assign = vi.fn();
    const realLocation = window.location;
    beforeEach(() => {
      window.sessionStorage.clear();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { pathname: "/mzansi-market", search: "?category=vehicles", assign },
      });
      getUser.mockResolvedValue({
        data: {
          user: {
            ...user("mfa"),
            last_sign_in_at: "2026-12-11T05:00:00Z",
            factors: [{ id: "f1", status: "verified" }],
          },
        },
      });
      getAuthenticatorAssuranceLevel.mockResolvedValue({
        data: { currentLevel: "aal1", nextLevel: "aal2" },
      });
    });
    afterEach(() => {
      Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    });

    it("asks for no account details and opens the two-step page once per sign-in", async () => {
      const first = renderHook(() => useAuth());
      await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
      expect(assign).toHaveBeenCalledExactlyOnceWith(
        "/account/two-step?next=%2Fmzansi-market%3Fcategory%3Dvehicles"
      );
      expect(useAuthStore.getState().user).toBeNull();
      expect(fetchFoundationAccountSession).not.toHaveBeenCalled();
      expect(readFoundationVerificationStatus).not.toHaveBeenCalled();
      first.unmount();

      // Left the two-step page without the code: signed out, not sent back.
      renderHook(() => useAuth());
      await waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
      expect(assign).toHaveBeenCalledTimes(1);
      expect(useAuthStore.getState().user).toBeNull();
    });

    it.each([
      ["the two-step page", "/account/two-step", "?next=%2F"],
      ["the reset page, which asks for the code itself", "/reset-password", "?link=marker"],
    ])("stays on %s", async (_label, pathname, search) => {
      window.sessionStorage.clear();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { pathname, search, assign },
      });
      renderHook(() => useAuth());
      await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
      expect(assign).not.toHaveBeenCalled();
    });
  });

  describe("an account read that asks for an authenticator app", () => {
    const assign = vi.fn();
    const realLocation = window.location;
    beforeEach(() => {
      window.sessionStorage.clear();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { pathname: "/organisation-invite", search: "?token=used", assign },
      });
      getUser.mockResolvedValue({
        data: { user: { ...user("admin"), last_sign_in_at: "2026-12-11T05:00:00Z" } },
      });
      fetchFoundationAccountSession.mockRejectedValue(
        Object.assign(new Error("forbidden"), { secondStep: "setup" })
      );
    });
    afterEach(() => {
      isLeavingPage.mockReturnValue(false);
      Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    });

    it("opens the set-up page, returning to this page", async () => {
      renderHook(() => useAuth());
      await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
      expect(assign).toHaveBeenCalledExactlyOnceWith(
        "/account/two-step?next=%2Forganisation-invite%3Ftoken%3Dused&setup=1"
      );
    });

    it("sends nobody anywhere while the page is being left (accepting an invitation)", async () => {
      // The Accept button loads the organisation console, whose own check
      // sends the new administrator to set up an app and back to the console.
      isLeavingPage.mockReturnValue(true);
      renderHook(() => useAuth());
      await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
      expect(assign).not.toHaveBeenCalled();
      expect(window.sessionStorage.length).toBe(0);
    });
  });

  it("loads the account once the session has its second sign-in step", async () => {
    getUser.mockResolvedValue({
      data: { user: { ...user("mfa"), factors: [{ id: "f1", status: "verified" }] } },
    });
    getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal2", nextLevel: "aal2" },
    });
    fetchFoundationAccountSession.mockResolvedValue(account("mfa"));
    renderHook(() => useAuth());
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe("mfa"));
    expect(readFoundationVerificationStatus).toHaveBeenCalledTimes(1);
  });

  it("signs out when the account session belongs to someone else", async () => {
    getUser.mockResolvedValue({ data: { user: user("old") } });
    fetchFoundationAccountSession.mockResolvedValue(account("other"));
    renderHook(() => useAuth());
    await waitFor(() => expect(useAuthStore.getState().isLoading).toBe(false));
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("deduplicates concurrent useAuth consumers and ignores INITIAL_SESSION", async () => {
    getUser.mockResolvedValue({ data: { user: user("dedup") } });
    fetchFoundationAccountSession.mockResolvedValue(account("dedup"));
    const first = renderHook(() => useAuth());
    const second = renderHook(() => useAuth());
    const third = renderHook(() => useAuth());
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe("dedup"));
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(fetchFoundationAccountSession).toHaveBeenCalledTimes(1);
    expect(onAuthStateChange).toHaveBeenCalledTimes(1);

    await act(async () => {
      authChanged("INITIAL_SESSION", { user: user("dedup") } as unknown as Session);
    });
    expect(getUser).toHaveBeenCalledTimes(1);

    first.unmount();
    second.unmount();
    third.unmount();
  });
});
