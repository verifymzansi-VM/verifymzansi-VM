/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockUsePathname, auth } = vi.hoisted(() => ({
  mockUsePathname: vi.fn(),
  auth: { isAuthenticated: false, isLoading: false },
}));

vi.mock("next/navigation", () => ({ usePathname: mockUsePathname }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth }));

import { PrelaunchBanner } from "./prelaunch-banner";
import { VIEWER_CHECK_EVENT } from "@/lib/engagement";

/** Runs past the pop-up's opening delay (300 ms) without waiting in real time. */
function passPopUpDelay() {
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
}

describe("PrelaunchBanner", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockUsePathname.mockReturnValue("/");
    auth.isAuthenticated = false;
  });

  it("never shows to a signed-in member", async () => {
    auth.isAuthenticated = true;
    vi.useFakeTimers();
    render(<PrelaunchBanner />);
    passPopUpDelay();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens as a pop-up telling visitors the site launches soon", async () => {
    render(<PrelaunchBanner />);
    const dialog = await screen.findByRole("dialog", {}, { timeout: 5000 });
    expect(dialog).toHaveTextContent("We're launching soon.");
    expect(dialog).toHaveTextContent("early preview");
  });

  it("closes on Escape and stays closed on a reload in the same tab", async () => {
    render(<PrelaunchBanner />);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    cleanup();
    vi.useFakeTimers();
    render(<PrelaunchBanner />);
    passPopUpDelay();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows again once the tab is closed and the site is opened again", async () => {
    render(<PrelaunchBanner />);
    fireEvent.click(await screen.findByRole("button", { name: "Explore the site" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    // A new tab or browser window starts with empty tab storage.
    cleanup();
    window.sessionStorage.clear();
    render(<PrelaunchBanner />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("stays out of the full-screen video viewer", async () => {
    mockUsePathname.mockReturnValue("/video-mode");
    vi.useFakeTimers();
    render(<PrelaunchBanner />);
    passPopUpDelay();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["/post/create", "/post/create-listing", "/dashboard/slots", "/admin/moderation"])(
    "stays off the task page %s",
    async (path) => {
      mockUsePathname.mockReturnValue(path);
      vi.useFakeTimers();
      render(<PrelaunchBanner />);
      passPopUpDelay();
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  );

  it("steps aside while a check asks for a click, and comes back after it", async () => {
    render(<PrelaunchBanner />);
    await screen.findByRole("dialog");
    act(() => {
      window.dispatchEvent(new CustomEvent(VIEWER_CHECK_EVENT, { detail: { pending: true } }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent(VIEWER_CHECK_EVENT, { detail: { pending: false } }));
    });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
