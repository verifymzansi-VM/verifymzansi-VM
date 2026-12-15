import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

import { PageTransition } from "./page-transition";

describe("PageTransition", () => {
  it("shows the first page at full opacity and fades in later navigations", () => {
    const { container, rerender } = render(<PageTransition>first</PageTransition>);
    expect(container.firstElementChild).not.toHaveClass("page-enter");

    pathname.current = "/about";
    rerender(<PageTransition>second</PageTransition>);
    expect(container.firstElementChild).toHaveClass("page-enter");
  });
});
