import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/about" }));

vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/components/layout/header", () => ({
  Header: () => <header data-testid="site-header" />,
}));
vi.mock("@/components/home/hero-banner-skeleton", () => ({
  HeroBannerSkeleton: () => (
    <div role="status" aria-label="Loading" data-testid="showroom-skeleton" />
  ),
}));

import GlobalLoading from "./loading";

describe("shared route loading fallback", () => {
  beforeEach(() => {
    pathname.current = "/about";
  });

  it("announces exactly one status named 'Loading'", () => {
    render(<GlobalLoading />);

    // getByRole throws when more than one status exists. A status takes no name
    // from its content, so its announced text is checked directly.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^Loading$/);
    expect(status).toHaveClass("sr-only");
  });

  // While a page streams in, the frame and the page are briefly in the document
  // together: the frame is only a picture, so it offers no landmarks, links or
  // focus of its own.
  it.each(["/", "/about", "/login", "/mzansi-market", "/dashboard"])(
    "draws an inert frame hidden from screen readers on %s",
    (path) => {
      pathname.current = path;
      const { container } = render(<GlobalLoading />);

      const frame = container.querySelector("[inert]");
      expect(frame).not.toBeNull();
      expect(frame).toHaveAttribute("aria-hidden", "true");
      expect(screen.queryAllByRole("main")).toHaveLength(0);
      expect(screen.queryAllByRole("link")).toHaveLength(0);
      expect(screen.getAllByRole("status")).toHaveLength(1);
    }
  );

  // While a page streams in, the frame and the page are briefly in the document
  // together; the skip link's target id belongs to the page alone.
  it.each(["/", "/about", "/login", "/mzansi-market", "/tourism-events/abc", "/dashboard"])(
    "leaves the page's main-content id to the page on %s",
    (path) => {
      pathname.current = path;
      const { container } = render(<GlobalLoading />);

      expect(container.querySelector("#main-content")).toBeNull();
    }
  );

  it("draws the site header above the placeholders, like the page it stands in for", () => {
    render(<GlobalLoading />);

    const header = screen.getByTestId("site-header");
    expect(header.nextElementSibling?.tagName).toBe("MAIN");
    expect(header.closest("[inert]")).not.toBeNull();
  });

  it("draws the homepage showroom placeholder on the homepage", () => {
    pathname.current = "/";
    render(<GlobalLoading />);

    expect(screen.getByTestId("site-header")).toBeInTheDocument();
    expect(screen.getByTestId("showroom-skeleton")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it.each(["/login", "/register", "/forgot-password", "/reset-password"])(
    "draws the sign-in shell without the site header on %s",
    (path) => {
      pathname.current = path;
      render(<GlobalLoading />);

      expect(screen.queryByTestId("site-header")).not.toBeInTheDocument();
      expect(
        screen.getAllByRole("link", { name: "VerifyMzansi home", hidden: true }).length
      ).toBeGreaterThan(0);
    }
  );

  it("draws the marketplace layout and its own placeholders on Mzansi Market", () => {
    pathname.current = "/mzansi-market";
    const { container } = render(<GlobalLoading />);

    expect(screen.getByTestId("site-header")).toBeInTheDocument();
    expect(container.querySelector(".bg-brand-green-950")).not.toBeNull();
  });

  it.each(["/banned", "/offline"])("draws no header on %s, which has none", (path) => {
    pathname.current = path;
    render(<GlobalLoading />);

    expect(screen.queryByTestId("site-header")).not.toBeInTheDocument();
    expect(screen.getByRole("main", { hidden: true })).toBeInTheDocument();
  });
});
