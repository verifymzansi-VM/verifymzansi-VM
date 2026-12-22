/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockUsePathname } = vi.hoisted(() => ({ mockUsePathname: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: mockUsePathname }));

import { FooterGetAppCard, GetAppCard, isFooterGetAppCardAllowed } from "./get-app-card";
import { getInstallPromptState, resetInstallPromptStore } from "@/lib/pwa/install-prompt-store";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = IPHONE.replace("Version/26.0", "CriOS/140.0");
// The guide is downloaded on the first tap, which can be slow on a busy machine.
const LOADED_ON_DEMAND = { timeout: 4000 };
let standalone = false;

function setUserAgent(value: string) {
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value });
}

async function offerPrompt(outcome: "accepted" | "dismissed") {
  const prompt = vi.fn().mockResolvedValue(undefined);
  const event = new Event("beforeinstallprompt");
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome, platform: "web" }) });
  await act(async () => {
    window.dispatchEvent(event);
  });
  return prompt;
}

describe("GetAppCard", () => {
  beforeEach(() => {
    standalone = false;
    window.localStorage.clear();
    resetInstallPromptStore();
    setUserAgent("Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile");
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: standalone,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("stays visible after the pop-up was dismissed", () => {
    window.localStorage.setItem("pwa-prompt-dismissed", String(Date.now()));
    render(<GetAppCard />);
    expect(screen.getByRole("button", { name: "Install app" })).toBeTruthy();
  });

  it("is hidden inside the installed app and once the app is installed", async () => {
    standalone = true;
    const { unmount } = render(<GetAppCard />);
    expect(screen.queryByRole("button", { name: "Install app" })).toBeNull();
    unmount();

    standalone = false;
    render(<GetAppCard />);
    expect(screen.getByRole("button", { name: "Install app" })).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(screen.queryByRole("button", { name: "Install app" })).toBeNull();
  });

  it("uses the browser's own install dialog when offered, then falls back to the steps", async () => {
    render(<GetAppCard />);
    const prompt = await offerPrompt("dismissed");

    fireEvent.click(screen.getByRole("button", { name: "Install app" }));
    await waitFor(() => expect(getInstallPromptState().prompt).toBeNull());
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Install app" }));
    expect(
      await screen.findByRole("dialog", { name: "Install VerifyMzansi" }, LOADED_ON_DEMAND)
    ).toBeTruthy();
    expect(screen.getByText("Tap Install app or Add to Home screen")).toBeTruthy();
  });

  it.each([
    ["Safari", IPHONE, /Tap ••• next to the address first/],
    ["Chrome", IPHONE_CHROME, /in your browser's menu/],
  ])("opens the iPhone guide for %s", async (_name, userAgent, hint) => {
    setUserAgent(userAgent);
    render(<GetAppCard />);
    fireEvent.click(screen.getByRole("button", { name: "Install app" }));

    expect(
      await screen.findByRole("dialog", { name: "Install on iPhone" }, LOADED_ON_DEMAND)
    ).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows in the footer on public pages, not on home or during tasks", () => {
    mockUsePathname.mockReturnValue("/mzansi-market");
    const { unmount } = render(<FooterGetAppCard />);
    expect(screen.getByRole("button", { name: "Install app" })).toBeTruthy();
    unmount();

    for (const path of ["/", "/install", "/post/create", "/billing/success", null]) {
      expect(isFooterGetAppCardAllowed(path), String(path)).toBe(false);
    }
  });
});
