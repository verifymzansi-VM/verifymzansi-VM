/**
 * @vitest-environment jsdom
 */
import React, { useEffect } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockPush,
  mockRefresh,
  mockToast,
  mockTurnstileRetry,
  mockEnsureCsrfTokenReady,
  turnstileLifecycle,
} = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockToast: vi.fn(),
  mockTurnstileRetry: vi.fn(),
  mockEnsureCsrfTokenReady: vi.fn(),
  turnstileLifecycle: {
    mounts: 0,
    unmounts: 0,
    retryTokens: [] as number[],
  },
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

vi.mock("@/lib/utils/csrf-client", () => ({
  ensureCsrfTokenReady: mockEnsureCsrfTokenReady,
  withCsrfHeaders: (headers?: HeadersInit) => {
    const nextHeaders = new Headers(headers);
    nextHeaders.set("x-csrf-token", "a".repeat(64));
    return nextHeaders;
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}));

vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
    <label {...props}>{children}</label>
  ),
}));

vi.mock("@/components/ui/google-oauth-button", () => ({
  GoogleOAuthButton: ({ mode }: { mode: string }) => <div data-testid={`google-${mode}`} />,
}));

vi.mock("@/lib/turnstile-client", () => ({
  TURNSTILE_DOMAIN_MISCONFIGURED_MESSAGE:
    "Security verification is unavailable on this page because the domain is not authorized. Please try again later.",
  TURNSTILE_UNAVAILABLE_MESSAGE:
    "Security verification is temporarily unavailable. Please try again later.",
  getTurnstileClientState: () => ({ mode: "configured", siteKey: "test-site-key" }),
}));

vi.mock("@/lib/utils/navigation", () => ({
  sanitizeReturnUrl: () => "/",
}));

vi.mock("@/components/ui/turnstile-widget", () => {
  const MockTurnstileWidget = ({
    onSuccess,
    onError,
    onLoad,
    onUnavailable,
    retryToken,
  }: {
    onSuccess?: (token: string) => void;
    onError?: (message: string) => void;
    onLoad?: () => void;
    onUnavailable?: (message: string) => void;
    retryToken?: number;
  }) => {
    useEffect(() => {
      turnstileLifecycle.mounts += 1;
      return () => {
        turnstileLifecycle.unmounts += 1;
      };
    }, []);

    turnstileLifecycle.retryTokens.push(retryToken ?? 0);

    return (
      <div data-testid="mock-turnstile-widget" data-retry-token={String(retryToken ?? 0)}>
        <button type="button" onClick={() => onSuccess?.(`token-${retryToken ?? 0}`)}>
          Trigger Turnstile Success
        </button>
        <button type="button" onClick={() => onLoad?.()}>
          Trigger Turnstile Load
        </button>
        <button type="button" onClick={() => onError?.("mock error")}>
          Trigger Turnstile Error
        </button>
        <button type="button" onClick={() => onUnavailable?.("mock unavailable")}>
          Trigger Turnstile Unavailable
        </button>
        <button
          type="button"
          onClick={() =>
            onUnavailable?.(
              "Security verification is unavailable on this page because the domain is not authorized. Please try again later."
            )
          }
        >
          Trigger Turnstile Domain Misconfiguration
        </button>
      </div>
    );
  };

  return {
    TurnstileWidget: Object.assign(MockTurnstileWidget, {
      retry: mockTurnstileRetry,
    }),
  };
});

import LoginPage from "@/app/(auth)/login/page";
import RegisterPage from "@/app/(auth)/register/page";

describe("auth page Turnstile retry behavior", () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    mockToast.mockReset();
    mockTurnstileRetry.mockReset();
    mockEnsureCsrfTokenReady.mockReset();
    mockEnsureCsrfTokenReady.mockResolvedValue("a".repeat(64));
    turnstileLifecycle.mounts = 0;
    turnstileLifecycle.unmounts = 0;
    turnstileLifecycle.retryTokens = [];
    vi.stubGlobal("fetch", vi.fn());
    window.history.replaceState({}, "", "/login");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries Turnstile on the login page without remounting the widget", async () => {
    render(<LoginPage />);

    expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "0");
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Error" }));

    const retryButton = await screen.findByRole("button", { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "1");
    });

    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    expect(turnstileLifecycle.mounts).toBe(1);
    expect(turnstileLifecycle.unmounts).toBe(0);
  });

  it("retries Turnstile on the register page without remounting the widget", async () => {
    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "0");
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Error" }));

    const retryButton = await screen.findByRole("button", { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "1");
    });

    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    expect(turnstileLifecycle.mounts).toBe(1);
    expect(turnstileLifecycle.unmounts).toBe(0);
  });

  it("blocks login submit while Turnstile is in an error state", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Error" }));

    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeDisabled();
  });

  it("shows retry action when Turnstile is unavailable on login", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Unavailable" }));

    const retryButton = await screen.findByRole("button", { name: /retry/i });
    expect(screen.getByText(/mock unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeDisabled();

    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "1");
    });
    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
  });

  it("does not show a login load failure once the Turnstile widget reports ready", async () => {
    vi.useFakeTimers();
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Load" }));

    await vi.advanceTimersByTimeAsync(25_000);

    expect(screen.queryByText(/security check failed to load/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("surfaces the domain authorization message on login and keeps submit blocked", async () => {
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole("button", { name: "Trigger Turnstile Domain Misconfiguration" })
    );

    expect(await screen.findByText(/domain is not authorized/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("resets the login Turnstile challenge after a failed submit", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Invalid email or password" }),
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "Password1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Success" }));
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "1");
    });

    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Invalid email or password", variant: "destructive" })
    );
  });

  it("blocks register submit while Turnstile is in an error state", async () => {
    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Error" }));

    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeDisabled();
  });

  it("surfaces the domain authorization message on register and keeps submit blocked", async () => {
    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    fireEvent.click(
      screen.getByRole("button", { name: "Trigger Turnstile Domain Misconfiguration" })
    );

    expect(await screen.findByText(/domain is not authorized/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("does not show a register load failure once the Turnstile widget reports ready", async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Load" }));

    await vi.advanceTimersByTimeAsync(25_000);

    expect(screen.queryByText(/security check failed to load/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("resets the register Turnstile challenge after a failed submit", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Registration failed. Please try again." }),
    });

    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Test" } });
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: "User" } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/sa mobile number/i), {
      target: { value: "0712345678" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "Password1234" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "Password1234" },
    });
    fireEvent.click(screen.getByLabelText(/i agree to the/i));
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Success" }));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(screen.getByTestId("mock-turnstile-widget")).toHaveAttribute("data-retry-token", "1");
    });

    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Registration failed", variant: "destructive" })
    );
  });

  it("bootstraps CSRF before posting the login form", async () => {
    const callOrder: string[] = [];
    mockEnsureCsrfTokenReady.mockImplementation(async () => {
      callOrder.push("csrf");
      return "a".repeat(64);
    });
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      callOrder.push("fetch");
      return {
        ok: true,
        json: async () => ({ success: true }),
      };
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "Password1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Success" }));
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    expect(callOrder.length).toBeGreaterThanOrEqual(2);
    expect(callOrder.at(-1)).toBe("fetch");
    expect(callOrder.slice(0, -1)).toEqual(expect.arrayContaining(["csrf"]));
    expect(mockEnsureCsrfTokenReady).toHaveBeenCalled();
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.headers).toEqual(
      expect.any(Headers)
    );
    expect(
      ((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.headers as Headers).get(
        "x-csrf-token"
      )
    ).toBe("a".repeat(64));
  });

  it("bootstraps CSRF before posting the register form", async () => {
    const callOrder: string[] = [];
    mockEnsureCsrfTokenReady.mockImplementation(async () => {
      callOrder.push("csrf");
      return "a".repeat(64);
    });
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      callOrder.push("fetch");
      return {
        ok: true,
        json: async () => ({ success: true }),
      };
    });

    window.history.replaceState({}, "", "/register");
    render(<RegisterPage />);

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Test" } });
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: "User" } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/sa mobile number/i), {
      target: { value: "0712345678" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "Password1234" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "Password1234" },
    });
    fireEvent.click(screen.getByLabelText(/i agree to the/i));
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Success" }));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    expect(callOrder.length).toBeGreaterThanOrEqual(2);
    expect(callOrder.at(-1)).toBe("fetch");
    expect(callOrder.slice(0, -1)).toEqual(expect.arrayContaining(["csrf"]));
    expect(mockEnsureCsrfTokenReady).toHaveBeenCalled();
    expect(
      ((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.headers as Headers).get(
        "x-csrf-token"
      )
    ).toBe("a".repeat(64));
  });

  it("bootstraps CSRF before resending a confirmation email", async () => {
    const callOrder: string[] = [];
    mockEnsureCsrfTokenReady.mockImplementation(async () => {
      callOrder.push("csrf");
      return "a".repeat(64);
    });
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      callOrder.push("fetch");
      return {
        ok: true,
        json: async () => ({ success: true, message: "sent" }),
      };
    });

    window.history.replaceState({}, "", "/login?registered=true");
    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Trigger Turnstile Success" }));
    fireEvent.click(screen.getAllByRole("button", { name: /resend confirmation/i })[0]);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    expect(callOrder.length).toBeGreaterThanOrEqual(2);
    expect(callOrder.at(-1)).toBe("fetch");
    expect(callOrder.slice(0, -1)).toEqual(expect.arrayContaining(["csrf"]));
    expect(mockEnsureCsrfTokenReady).toHaveBeenCalled();
    expect(
      ((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.headers as Headers).get(
        "x-csrf-token"
      )
    ).toBe("a".repeat(64));
  });
});
