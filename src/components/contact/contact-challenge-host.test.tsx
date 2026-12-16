import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECK_IN_VIEW_AFTER_MS, ContactChallengeHost } from "./contact-challenge-host";
import {
  CHECK_FAILED_MESSAGE,
  CheckCancelled,
  arm,
  resetRevealStoreForTests,
  revealNumbers,
} from "@/lib/contact/reveal-store";

let askToClick: (() => void) | null = null;
let fail: ((error: string) => void) | null = null;
let appearance: string | undefined;
let success: ((token: string) => void) | null = null;
vi.mock("@/components/ui/turnstile-widget", () => ({
  TurnstileWidget: (props: {
    onInteractive: () => void;
    onError: (error: string) => void;
    onSuccess: (token: string) => void;
    appearance?: string;
  }) => {
    success = props.onSuccess;
    askToClick = props.onInteractive;
    fail = props.onError;
    appearance = props.appearance;
    return <span>Turnstile</span>;
  },
}));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

describe("the contact check card", () => {
  beforeEach(() => {
    resetRevealStoreForTests();
    askToClick = null;
    fail = null;
    appearance = undefined;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stays out of sight when Cloudflare wants a click before anyone has tapped", () => {
    render(<ContactChallengeHost />);
    act(() => {
      arm();
    });
    act(() => askToClick?.());
    expect(screen.queryByText("One quick check, then the number opens")).toBeNull();
  });

  it("shows itself once a WhatsApp or Call tap is waiting for the check", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<ContactChallengeHost />);
    act(() => {
      arm();
    });
    act(() => askToClick?.());
    act(() => {
      void revealNumbers({ targetType: "listing", targetId: "l1" });
    });
    expect(screen.getByText("One quick check, then the number opens")).toBeInTheDocument();
  });

  it("shows Cloudflare's check in the card when a tap has waited a few seconds", () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn());
    render(<ContactChallengeHost />);
    act(() => {
      arm();
      void revealNumbers({ targetType: "listing", targetId: "l1" });
    });
    expect(screen.queryByText("One quick check, then the number opens")).toBeNull();
    expect(appearance).toBe("interaction-only");
    act(() => {
      vi.advanceTimersByTime(CHECK_IN_VIEW_AFTER_MS);
    });
    expect(screen.getByText("One quick check, then the number opens")).toBeInTheDocument();
    expect(appearance).toBe("always");
  });

  it("gives a failed out-of-sight check one more go in view, then a plain message", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<ContactChallengeHost />);
    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      arm();
      outcome = revealNumbers({ targetType: "listing", targetId: "l1" });
    });
    const settled = vi.fn();
    void outcome.catch(settled);
    act(() => fail?.("300010"));
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    expect(screen.getByText("One quick check, then the number opens")).toBeInTheDocument();
    expect(appearance).toBe("always");
    act(() => fail?.("300010"));
    await expect(outcome).rejects.toThrow(CHECK_FAILED_MESSAGE);
  });

  it("closes from its card: the waiting tap ends quietly and nothing is fetched", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ContactChallengeHost />);
    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      arm();
      outcome = revealNumbers({ targetType: "listing", targetId: "l1" });
    });
    act(() => askToClick?.());
    fireEvent.click(screen.getByRole("button", { name: "Close the check" }));
    await expect(outcome).rejects.toBeInstanceOf(CheckCancelled);
    expect(screen.queryByText("One quick check, then the number opens")).toBeNull();
    expect(appearance).toBe("interaction-only");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("after a failed check, the next tap shows the check in view at once", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<ContactChallengeHost />);
    act(() => {
      arm();
    });
    // The out-of-sight check fails before anyone taps.
    act(() => fail?.("300010"));
    act(() => {
      void revealNumbers({ targetType: "listing", targetId: "l1" }).catch(() => undefined);
    });
    expect(screen.getByText("One quick check, then the number opens")).toBeInTheDocument();
    expect(appearance).toBe("always");
  });

  it("shows a plain message when the server turns the check's answer down", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: "CAPTCHA verification failed" }), { status: 400 })
        )
    );
    render(<ContactChallengeHost />);
    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      arm();
      outcome = revealNumbers({ targetType: "listing", targetId: "l1" });
    });
    act(() => success?.("token"));
    await expect(outcome).rejects.toThrow(CHECK_FAILED_MESSAGE);
  });

  it("leaves full screen when the card shows, so the visitor can see it", () => {
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "fullscreenElement", {
      value: document.body,
      configurable: true,
    });
    Object.defineProperty(document, "exitFullscreen", {
      value: exitFullscreen,
      configurable: true,
    });
    try {
      vi.stubGlobal("fetch", vi.fn());
      render(<ContactChallengeHost />);
      act(() => {
        arm();
        void revealNumbers({ targetType: "listing", targetId: "l1" });
      });
      expect(exitFullscreen).not.toHaveBeenCalled();
      act(() => askToClick?.());
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    }
  });
});
