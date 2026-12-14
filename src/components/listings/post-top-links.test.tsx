import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PostTopLinks } from "./post-links";

describe("the links row under a post's name", () => {
  it("shows the website by its address, then booking, tickets, ordering, the app and social pages", () => {
    render(
      <PostTopLinks
        website="https://www.mzansibites.co.za"
        booking={{ href: "https://book.example.co.za", label: "Book online" }}
        tickets="https://tickets.example.co.za"
        order="https://order.example.co.za"
        appStore="https://apps.apple.com/za/app/x/id1"
        playStore="https://play.google.com/store/apps/details?id=x"
        social={{ instagram: "https://instagram.com/bites" }}
      />
    );
    const row = screen.getByRole("navigation", { name: "Links" });
    expect(
      within(row)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual([
      "mzansibites.co.za",
      "Book online",
      "Buy tickets",
      "Order online",
      "App Store",
      "Google Play",
      "Instagram",
    ]);
    // Every link but the website (counted by its address) is its own kind of tap.
    const kinds = within(row)
      .getAllByRole("link")
      .map((link) => link.getAttribute("data-contact-action"));
    expect(kinds).toEqual([
      null,
      "booking_click",
      "ticket_click",
      "order_click",
      "app_click",
      "app_click",
      "social_click",
    ]);
    for (const link of within(row).getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
    }
  });

  it("drops unsafe links and shows nothing when there are none", () => {
    const { container } = render(
      <PostTopLinks website="javascript:alert(1)" order="ftp://x" social={{}} />
    );
    expect(container.innerHTML).toBe("");
  });
});
