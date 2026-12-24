import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TurnstileClient from "@/lib/turnstile-client";
import LoginPage from "./page";

const pushMock = vi.fn();
const toastMock = vi.fn();

vi.mock("@/lib/turnstile-client", async (importOriginal) => ({
  ...(await importOriginal<typeof TurnstileClient>()),
  getTurnstileClientState: () => ({ mode: "configured", siteKey: "test-site-key" }),
}));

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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

vi.mock("@/components/ui/google-oauth-button", () => ({
  GoogleOAuthButton: ({ mode }: { mode: string }) => <div data-testid={`google-oauth-${mode}`} />,
}));

vi.mock("@/components/ui/turnstile-widget", async () => {
  const { useEffect } = await import("react");
  return {
    TurnstileWidget: Object.assign(
      ({
        onSuccess,
        retryToken = 0,
      }: {
        onSuccess?: (token: string) => void;
        retryToken?: number;
      }) => {
        useEffect(() => {
          onSuccess?.(`test-turnstile-token-${retryToken}`);
        }, [onSuccess, retryToken]);
        return <div data-testid="turnstile-widget" />;
      },
      { retry: vi.fn() }
    ),
  };
});

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, "", "/login");
  });

  it("shows the post-registration email confirmation banner", async () => {
    window.history.pushState({}, "", "/login?registered=true");

    render(<LoginPage />);

    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(
      screen.getByText(/If this email can be used, a confirmation link is on its way/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Resend confirmation$/i })).toBeInTheDocument();
  });

  it("says registration is by invitation after an invite-only sign-up", async () => {
    window.history.pushState({}, "", "/login?registered=invite");

    render(<LoginPage />);

    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(
      screen.getByText(
        "VerifyMzansi is open by invitation for now. If this email was invited, we've sent it a confirmation link. Nothing there after a few minutes? Resend it, or sign up with the email address your invitation was sent to."
      )
    ).toBeInTheDocument();
  });

  it.each([
    ["registration_closed", "Sign-up is by invitation for now"],
    ["registration_unavailable", "This email can't be used to register"],
    ["google_cancelled", "Google sign-in was not completed"],
  ])("explains a Google sign-in that came back with %s", async (error, title) => {
    window.history.pushState({}, "", `/login?error=${error}`);

    render(<LoginPage />);

    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title })));
    expect(toastMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Authentication failed" })
    );
  });

  it("shows the invitation-only Google refusal as information, not as an error", async () => {
    window.history.pushState({}, "", "/login?error=registration_closed");

    render(<LoginPage />);

    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Sign-up is by invitation for now" })
      )
    );
    const call = toastMock.mock.calls.find(
      ([options]) => options.title === "Sign-up is by invitation for now"
    );
    expect(call?.[0]).not.toHaveProperty("variant");
  });

  it("shows the email confirmed banner when redirected from confirmation", async () => {
    window.history.pushState({}, "", "/login?confirmed=true");

    render(<LoginPage />);

    expect(await screen.findByText("Email confirmed!")).toBeInTheDocument();
    expect(
      screen.getByText(/Your email address has been verified\. You can now sign in/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Sign in to your account/i })).toBeInTheDocument();
  });

  it("does not show the resend confirmation section for plain login visitors", async () => {
    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Sign in to your account/i })).toBeInTheDocument();
    });

    expect(screen.queryByText(/Need a new confirmation email\?/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Resend confirmation$/i })
    ).not.toBeInTheDocument();
  });

  it("preserves the destination while removing the email confirmation flag", async () => {
    window.history.pushState(
      { preserved: true },
      "",
      "/login?confirmed=true&returnUrl=%2Fverification"
    );
    document.cookie = `vm_csrf=${"c".repeat(64)}; path=/`;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
    );
    render(<LoginPage />);
    await waitFor(() => expect(window.location.search).toBe("?returnUrl=%2Fverification"));
    expect(window.history.state).toEqual({ preserved: true });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nomsa@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/verification"));
    vi.unstubAllGlobals();
  });

  it("tells people where they will land when a returnUrl is present", async () => {
    window.history.pushState({}, "", "/login?returnUrl=%2Fverification");

    render(<LoginPage />);

    expect(
      await screen.findByText(/We'll take you to your verification next/i)
    ).toBeInTheDocument();
  });

  it("ignores unsafe returnUrl values in the page copy", async () => {
    window.history.pushState({}, "", "/login?returnUrl=https%3A%2F%2Fevil.example");

    render(<LoginPage />);

    expect(await screen.findByText(/^Welcome back\.$/)).toBeInTheDocument();
  });

  it("links to password recovery and sign-up", async () => {
    render(<LoginPage />);

    expect(screen.getByRole("link", { name: /forgot password/i })).toHaveAttribute(
      "href",
      "/forgot-password"
    );
    expect(screen.getByRole("link", { name: /create an account/i })).toHaveAttribute(
      "href",
      "/register"
    );
  });

  it("enables the email and password fields after hydration", async () => {
    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toBeEnabled();
      expect(screen.getByLabelText("Password")).toBeEnabled();
    });
  });

  it("refreshes the single-use CAPTCHA after confirmation resend before login", async () => {
    window.history.pushState({}, "", "/login?registered=true");
    document.cookie = `vm_csrf=${"c".repeat(64)}; path=/`;
    const consumed = new Set<string>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { turnstileToken: string };
        const fresh = !consumed.has(body.turnstileToken);
        consumed.add(body.turnstileToken);
        return new Response(
          JSON.stringify(fresh ? { success: true } : { error: "CAPTCHA already consumed" }),
          { status: fresh ? 200 : 400 }
        );
      })
    );
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText("Email")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nomsa@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Resend confirmation$/i }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Request received" }))
    );
    // The resend handler's finally block resets the single-use CAPTCHA: it
    // clears the consumed token and bumps the widget retryToken, and the
    // mocked widget re-issues the fresh token from a passive effect. Flush
    // that effect before submitting so the login payload carries the new
    // token instead of racing it (this flaked under CI load).
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    await waitFor(() => expect(pushMock).toHaveBeenCalled());
    expect(consumed.size).toBe(2);
  });

  it("shows the resend-confirmation prompt when the API returns email_not_confirmed", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ token: "c".repeat(64) }), { status: 200 })
        );
      }
      if (url.includes("/api/auth/login")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: "Please confirm your email address before signing in.",
              code: "email_not_confirmed",
            }),
            { status: 403 }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toBeEnabled();
    });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "unconfirmed@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "CorrectPass1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));

    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Resend confirmation$/i })).toBeInTheDocument();
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Please confirm your email address before signing in.",
        variant: "destructive",
      })
    );

    vi.unstubAllGlobals();
  });
  it.each([
    ["a refused sign-in", 401, {}, true],
    ["an unconfirmed email", 401, { code: "email_not_confirmed" }, false],
    ["too many attempts", 429, {}, false],
  ])("shows the Google help only after %s", async (_label, status, extra, shown) => {
    document.cookie = `vm_csrf=${"c".repeat(64)}; path=/`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Refused", ...extra }, { status }))
    );
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText("Email")).toBeEnabled());
    expect(screen.queryByText("Joined with Google?")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nomsa@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Refused" }))
    );
    if (shown) expect(await screen.findByText("Joined with Google?")).toBeInTheDocument();
    else expect(screen.queryByText("Joined with Google?")).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("gets a fresh single-use CAPTCHA and keeps input after a network failure", async () => {
    document.cookie = `vm_csrf=${"c".repeat(64)}; path=/`;
    const tokens: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { turnstileToken: string };
        tokens.push(body.turnstileToken);
        if (tokens.length === 1) throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      })
    );
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText("Email")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nomsa@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Something went wrong" })
      )
    );
    expect(screen.getByLabelText("Email")).toHaveValue("nomsa@example.com");
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    await waitFor(() => expect(pushMock).toHaveBeenCalled());
    expect(tokens).toHaveLength(2);
    expect(tokens[1]).not.toBe(tokens[0]);
    vi.unstubAllGlobals();
  });
});
