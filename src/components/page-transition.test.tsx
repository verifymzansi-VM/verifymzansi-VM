import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

import { PageTransition } from "./page-transition";

/** The wrapper element before and after an in-app navigation. */
function navigate(from: string, to: string) {
  pathname.current = from;
  const { container, rerender } = render(<PageTransition>page</PageTransition>);
  const before = container.firstElementChild;
  pathname.current = to;
  rerender(<PageTransition>page</PageTransition>);
  return { before, after: container.firstElementChild };
}

describe("PageTransition", () => {
  afterEach(() => {
    pathname.current = "/";
  });

  // Must stay first: "first page" is once per module load.
  it("shows the first page at full opacity and fades in later navigations", () => {
    const { container, rerender } = render(<PageTransition>first</PageTransition>);
    expect(container.firstElementChild).not.toHaveClass("page-enter");

    pathname.current = "/about";
    rerender(<PageTransition>second</PageTransition>);
    expect(container.firstElementChild).toHaveClass("page-enter");
  });

  it.each([
    ["/admin", "/admin/reports"],
    ["/admin/reports", "/admin/support"],
    ["/admin/governance/appeals/1", "/admin/governance/appeals/2"],
  ])("keeps the wrapper between the admin pages %s and %s", (from, to) => {
    const { before, after } = navigate(from, to);
    expect(after).toBe(before);
    // Fading the kept wrapper would flash the header and menu too.
    expect(after).not.toHaveClass("page-enter");
  });

  it.each([
    ["two public pages", "/about", "/pricing"],
    ["admin and a public page", "/admin/reports", "/about"],
    ["admin and a path that only starts with the same letters", "/admin", "/administrator"],
    ["two paths that only start with the same letters", "/administrator", "/administrator/help"],
  ])("replaces the wrapper, so the page fades in, between %s", (_name, from, to) => {
    const { before, after } = navigate(from, to);
    expect(after).not.toBe(before);
    expect(after).toHaveClass("page-enter");
  });

  it("replaces the wrapper between a public page and admin", () => {
    const { before, after } = navigate("/about", "/admin");
    expect(after).not.toBe(before);
    expect(after).not.toHaveClass("page-enter");
  });
});
