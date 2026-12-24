import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TurnstileClient from "@/lib/turnstile-client";

const { mockToast, mockEnsureCsrfTokenReady, mockTurnstileRetry, turnstileBehaviour } = vi.hoisted(
  () => ({
    mockToast: vi.fn(),
    mockEnsureCsrfTokenReady: vi.fn(),
    mockTurnstileRetry: vi.fn(),
    turnstileBehaviour: { mode: "success" as "success" | "error" },
  })
);

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));

vi.mock("@/lib/utils/csrf-client", () => ({
  ensureCsrfTokenReady: mockEnsureCsrfTokenReady,
  withCsrfHeaders: (headers?: HeadersInit) => {
    const nextHeaders = new Headers(headers);
    nextHeaders.set("x-csrf-token", "a".repeat(64));
    return nextHeaders;
  },
}));

vi.mock("@/lib/turnstile-client", async (importOriginal) => ({
  ...(await importOriginal<typeof TurnstileClient>()),
  getTurnstileClientState: () => ({ mode: "configured", siteKey: "test-site-key" }),
}));

vi.mock("@/components/ui/turnstile-widget", async () => {
  const { useEffect } = await import("react");
  return {
    TurnstileWidget: Object.assign(
      ({
        onSuccess,
        onError,
        retryToken = 0,
      }: {
        onSuccess?: (token: string) => void;
        onError?: () => void;
        retryToken?: number;
      }) => {
        useEffect(() => {
          if (turnstileBehaviour.mode === "error") onError?.();
          else onSuccess?.(`token-${retryToken}`);
        }, [onError, onSuccess, retryToken]);
        return <div data-testid="turnstile-widget" data-retry-token={String(retryToken)} />;
      },
      { retry: mockTurnstileRetry }
    ),
  };
});

import ForgotPasswordPage from "./page";

async function submitEmail(email: string) {
  await waitFor(() => expect(screen.getByLabelText("Email")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));
}

describe("ForgotPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    turnstileBehaviour.mode = "success";
    window.history.replaceState(null, "", "/forgot-password");
    mockEnsureCsrfTokenReady.mockResolvedValue("a".repeat(64));
  });

  it("bootstraps CSRF before posting and confirms without revealing whether the account exists", async () => {
    const callOrder: string[] = [];
    mockEnsureCsrfTokenReady.mockImplementation(async () => {
      callOrder.push("csrf");
      return "a".repeat(64);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callOrder.push("fetch");
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      })
    );

    render(<ForgotPasswordPage />);
    await submitEmail("nomsa@example.com");

    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    expect(screen.getByText(/has an account/i)).toHaveTextContent(
      "If nomsa@example.com has an account, a reset link is on its way. Open it in this same browser, on this device. Nothing there after a few minutes? Check your spam folder, then ask again."
    );
    expect(callOrder.at(-1)).toBe("fetch");
    expect(callOrder).toContain("csrf");
    expect(screen.getByRole("link", { name: /back to sign in/i })).toHaveAttribute(
      "href",
      "/login"
    );

    vi.unstubAllGlobals();
  });

  it("does not post when the CSRF token cannot be prepared", async () => {
    mockEnsureCsrfTokenReady.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<ForgotPasswordPage />);
    await submitEmail("nomsa@example.com");

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Security check failed", variant: "destructive" })
      )
    );
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it("asks for a fresh security check after a failed request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ error: "Too many requests" }), { status: 429 })
      )
    );

    render(<ForgotPasswordPage />);
    await submitEmail("nomsa@example.com");

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Reset request failed", description: "Too many requests" })
      )
    );
    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("turnstile-widget")).toHaveAttribute("data-retry-token", "1")
    );

    vi.unstubAllGlobals();
  });
  it("asks for a fresh security check after a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      })
    );

    render(<ForgotPasswordPage />);
    await submitEmail("nomsa@example.com");

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Something went wrong" })
      )
    );
    expect(mockTurnstileRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Email")).toHaveValue("nomsa@example.com");

    vi.unstubAllGlobals();
  });

  it("shows an alert when redirected back with error=recovery_failed", async () => {
    window.history.replaceState(null, "", "/forgot-password?error=recovery_failed");
    render(<ForgotPasswordPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/different browser.*same browser/i);
  });

  it("says the site was busy when the reset link could not be opened", async () => {
    window.history.replaceState(null, "", "/forgot-password?error=busy");
    render(<ForgotPasswordPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/busy right now.*wait a minute/i);
  });

  it("disables submit and never sends turnstile-unavailable when Turnstile errors", async () => {
    turnstileBehaviour.mode = "error";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<ForgotPasswordPage />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /send reset link/i })).toBeDisabled()
    );
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
