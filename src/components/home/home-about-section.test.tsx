import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HomeAboutSection } from "./home-about-section";

describe("HomeAboutSection", () => {
  it("leaves out on desktop what the welcome at the top already shows", () => {
    render(<HomeAboutSection />);

    expect(
      screen.getByText(/connects you with local businesses, items for sale, services/).className
    ).toContain("lg:hidden");
    expect(screen.getByRole("list", { name: "Verification badges" }).className).toContain(
      "lg:hidden"
    );
  });

  it("keeps the heading, the steps and the links on every screen", () => {
    render(<HomeAboutSection />);

    expect(screen.getByRole("heading", { name: "Know who you’re dealing with." })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Post in 3 steps" }).className).not.toContain(
      "hidden"
    );
    expect(screen.getByRole("navigation", { name: "Learn more" }).className).not.toContain(
      "hidden"
    );
  });
});
