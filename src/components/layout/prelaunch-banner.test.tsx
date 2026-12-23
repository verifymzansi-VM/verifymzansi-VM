/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockUsePathname, auth } = vi.hoisted(() => ({
  mockUsePathname: vi.fn(),
  auth: { isAuthenticated: false, isLoading: false },
}));

vi.mock("next/navigation", () => ({ usePathname: mockUsePathname }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth }));

import { PrelaunchBanner } from "./prelaunch-banner";
import { VIEWER_CHECK_EVENT } from "@/lib/engagement";
import { OFFICIAL_SOCIAL_LINK_DEFAULTS } from "@/lib/official-social-links";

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

  it.each(["/", "/billing"])("never shows to a signed-in member (%s)", async (pathname) => {
    mockUsePathname.mockReturnValue(pathname);
    auth.isAuthenticated = true;
    render(<PrelaunchBanner />);
    // Long enough for the pop-up (300 ms) and its code to arrive for a visitor.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_500)));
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
    expect(dialog).toHaveTextContent("example pages");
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

  it.each(["/login", "/register", "/forgot-password", "/reset-password"])(
    "never covers the account page %s, and shows once the visitor moves on",
    async (path) => {
      mockUsePathname.mockReturnValue(path);
      vi.useFakeTimers();
      const { rerender } = render(<PrelaunchBanner />);
      passPopUpDelay();
      expect(screen.queryByRole("dialog")).toBeNull();

      vi.useRealTimers();
      mockUsePathname.mockReturnValue("/");
      rerender(<PrelaunchBanner />);
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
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

  it("invites visitors to follow the four official accounts, between Explore and Close", async () => {
    render(<PrelaunchBanner />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Follow us for launch news and updates");

    const expected: Array<[string, string]> = [
      ["VerifyMzansi on Facebook (opens in a new tab)", OFFICIAL_SOCIAL_LINK_DEFAULTS.facebook],
      ["@verify.mzansi on Instagram (opens in a new tab)", OFFICIAL_SOCIAL_LINK_DEFAULTS.instagram],
      ["@verifymzansi on TikTok (opens in a new tab)", OFFICIAL_SOCIAL_LINK_DEFAULTS.tiktok],
      ["@VerifyMzansi on YouTube (opens in a new tab)", OFFICIAL_SOCIAL_LINK_DEFAULTS.youtube],
    ];
    const links = within(dialog).getAllByRole("link");
    expect(links).toEqual(expected.map(([name]) => within(dialog).getByRole("link", { name })));
    links.forEach((link, index) => {
      expect(link).toHaveAttribute("href", expected[index][1]);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // A 44 px touch target with the pop-up's white focus ring, never a filled button.
      expect(link.className).toMatch(/\bmin-h-11\b/);
      expect(link.className).toMatch(/\bmin-w-11\b/);
      expect(link.className).toMatch(/focus-visible:ring-white/);
      expect(link.className).not.toMatch(/\bbg-/);
      expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    });
    expect(dialog.innerHTML).not.toMatch(/linkedin|twitter|x\.com/i);

    // Tab order: Explore the site, the four accounts, then Close.
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>("a[href], button"));
    expect(focusable.map((node) => node.getAttribute("aria-label") ?? node.textContent)).toEqual([
      "Explore the site",
      ...expected.map(([name]) => name),
      "Close",
    ]);
  });

  it("stays open when a visitor opens one of the accounts", async () => {
    render(<PrelaunchBanner />);
    const dialog = await screen.findByRole("dialog");
    const instagram = within(dialog).getByRole("link", {
      name: "@verify.mzansi on Instagram (opens in a new tab)",
    });
    // jsdom cannot open a new tab; stop the navigation and keep the click.
    instagram.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(instagram);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
