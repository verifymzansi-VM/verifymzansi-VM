import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("leavePageFor", () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.resetModules();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn() },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  });

  it("marks the page as being left and loads the new address", async () => {
    const { isLeavingPage, leavePageFor } = await import("./auth-navigation");
    expect(isLeavingPage()).toBe(false);

    leavePageFor("/dashboard/organisation/acme");

    expect(window.location.assign).toHaveBeenCalledWith("/dashboard/organisation/acme");
    expect(isLeavingPage()).toBe(true);
  });

  it("clears the mark when the page is restored from the back/forward cache", async () => {
    const { isLeavingPage, leavePageFor } = await import("./auth-navigation");
    leavePageFor("/dashboard/organisation/acme");

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));

    expect(isLeavingPage()).toBe(false);
  });
});
