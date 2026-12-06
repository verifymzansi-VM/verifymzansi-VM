import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HomeWelcome } from "./home-welcome";

describe("HomeWelcome", () => {
  it("shows the approved positioning statement", () => {
    render(<HomeWelcome />);

    expect(screen.getByText(/Discover, connect and do business/)).toBeInTheDocument();
    expect(screen.getByText("with confidence.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "VerifyMzansi is a trusted South African platform connecting people with businesses, products, services, tourism and events from ID-reviewed posters."
      )
    ).toBeInTheDocument();
  });

  it("uses the shield alone as the logo, with an accessible name", () => {
    render(<HomeWelcome />);

    expect(screen.getByRole("img", { name: "VerifyMzansi" })).toBeInTheDocument();
    expect(screen.queryByLabelText("VerifyMzansi logo")).not.toBeInTheDocument();
  });

  it("links to the latest posts and to what we check", () => {
    render(<HomeWelcome />);

    expect(screen.getByRole("link", { name: /Start exploring/ })).toHaveAttribute(
      "href",
      "#latest-posts"
    );
    expect(screen.getByRole("link", { name: /What we check/ })).toHaveAttribute(
      "href",
      "/help/business-verification"
    );
  });

  it("lists the three patches by their names", () => {
    render(<HomeWelcome />);

    const patches = screen.getByRole("list", { name: "Patches on posts" });
    expect(
      within(patches)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["ID reviewed", "CIPC registered", "Seen by VerifyMzansi"]);
  });

  it("is desktop-only", () => {
    const { container } = render(<HomeWelcome />);

    for (const layer of Array.from(container.children)) {
      expect(layer.className).toContain("hidden");
      expect(layer.className).toMatch(/lg:(block|flex)/);
    }
  });

  it("fits short windows: never cuts the text, drops the patch row below 580 px", () => {
    const { container } = render(<HomeWelcome />);

    // safe centring keeps the top of the text visible if it is ever too tall.
    expect(container.children[1].className).toContain("[align-items:safe_center]");
    expect(screen.getByRole("list", { name: "Patches on posts" }).className).toContain(
      "[@media(max-height:580px)]:hidden"
    );
  });
});
