import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSignOut,
  mockClearClientAccountState,
  mockListFactors,
  mockChallengeAndVerify,
  mockRouterReplace,
  mockRouterRefresh,
  mockRouterPush,
  mockGetUser,
  mockReadRestoredOwnProfile,
  mockToast,
} = vi.hoisted(() => ({
  mockSignOut: vi.fn(),
  mockClearClientAccountState: vi.fn(),
  mockListFactors: vi.fn(),
  mockChallengeAndVerify: vi.fn(),
  mockRouterReplace: vi.fn(),
  mockRouterRefresh: vi.fn(),
  mockRouterPush: vi.fn(),
  mockGetUser: vi.fn(),
  mockReadRestoredOwnProfile: vi.fn(),
  mockToast: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockRouterReplace,
    refresh: mockRouterRefresh,
    push: mockRouterPush,
  }),
  usePathname: () => "/banned",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/layout/header", () => ({
  Header: () => <header data-testid="header" />,
}));
vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer data-testid="footer" />,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
vi.mock("@/hooks/use-auth", () => ({
  clearClientAccountState: mockClearClientAccountState,
  signOutBrowserSession: vi.fn(),
}));
vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({
    auth: {
      signOut: mockSignOut,
      getUser: mockGetUser,
      mfa: {
        listFactors: mockListFactors,
        challengeAndVerify: mockChallengeAndVerify,
      },
    },
  }),
  readRestoredOwnProfile: mockReadRestoredOwnProfile,
}));

import { BannedPageContent } from "@/app/banned/banned-content";
import { StaffTwoStepClient } from "@/app/staff/two-step/two-step-client";
import CompleteProfilePage from "@/app/dashboard/complete-profile/page";
import { GET as authCallbackGet } from "@/app/(auth)/auth/callback/route";
import { routeRequest } from "@/proxy-handler";

describe("Phase 1 reliability regressions", () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSignOut.mockResolvedValue({ error: null });
    mockClearClientAccountState.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", { value: originalLocation, writable: true });
  });

  it("lets banned users sign out cleanly from /banned", async () => {
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, origin: "https://verifymzansi.com", assign },
      writable: true,
    });

    render(<BannedPageContent />);
    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" }));
    expect(mockClearClientAccountState).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("https://verifymzansi.com/login");
  });

  it("recovers when listFactors or challengeAndVerify rejects on /staff/two-step", async () => {
    mockListFactors.mockRejectedValueOnce(new Error("network down"));
    const { unmount } = render(<StaffTwoStepClient next="/admin" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /authenticator settings could not be loaded/i
    );
    unmount();

    mockListFactors.mockResolvedValueOnce({
      data: { totp: [{ id: "factor-1", status: "verified" }] },
      error: null,
    });
    mockChallengeAndVerify.mockRejectedValueOnce(new Error("timeout"));
    render(<StaffTwoStepClient next="/admin" />);

    const input = await screen.findByLabelText(/6-digit code/i);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify code/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not verify that code/i);
    expect(screen.getByRole("button", { name: /verify code/i })).toBeEnabled();
  });

  it("redirects legacy /?code=... links with backend=foundation so /auth/callback accepts them", async () => {
    const redirect = await routeRequest(new NextRequest("https://verifymzansi.com/?code=abc123"));
    const loc = redirect.headers.get("location") ?? "";
    expect(redirect.status).toBe(307);
    expect(loc).toContain("/auth/callback");
    expect(loc).toContain("backend=foundation");
    expect(loc).toContain("code=abc123");
    expect(typeof authCallbackGet).toBe("function");
  });

  it("handles 429 retryAfter on OTP verify and defaults already-verified users to /dashboard", async () => {
    window.history.replaceState(null, "", "/dashboard/complete-profile");
    mockGetUser.mockResolvedValue({ data: { user: { id: "u1" } } });
    mockReadRestoredOwnProfile.mockResolvedValue({ phone: "+27821234567" });

    const { unmount } = render(<CompleteProfilePage />);
    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith("/dashboard"));
    unmount();

    mockRouterPush.mockClear();
    mockReadRestoredOwnProfile.mockResolvedValue({ phone: null, pending_phone: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/otp/send")) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ error: "Too many attempts. Try again in 2 minutes.", retryAfter: 120 }),
          { status: 429, headers: { "Retry-After": "120" } }
        );
      })
    );

    render(<CompleteProfilePage />);
    const phoneInput = await screen.findByLabelText(/sa mobile number/i);
    fireEvent.change(phoneInput, { target: { value: "0821234567" } });
    fireEvent.click(screen.getByRole("button", { name: /send code/i }));

    const otpInput = await screen.findByLabelText(/6-digit code/i);
    fireEvent.change(otpInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /^verify$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many attempts/i);
    expect(screen.getByRole("button", { name: /^verify$/i })).toBeDisabled();
  });
});
