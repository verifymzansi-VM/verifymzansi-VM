import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactChallengeHost } from "./contact-challenge-host";
import { arm, resetRevealStoreForTests, revealNumbers } from "@/lib/contact/reveal-store";

let askToClick: (() => void) | null = null;
vi.mock("@/components/ui/turnstile-widget", () => ({
  TurnstileWidget: (props: { onInteractive: () => void }) => {
    askToClick = props.onInteractive;
    return <span>Turnstile</span>;
  },
}));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

describe("the contact check card", () => {
  beforeEach(() => {
    resetRevealStoreForTests();
    askToClick = null;
  });
  afterEach(() => vi.unstubAllGlobals());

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
});
