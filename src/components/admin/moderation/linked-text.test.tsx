import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LinkedText } from "./linked-text";

describe("LinkedText", () => {
  it("links web addresses in free text and keeps the rest as text", () => {
    const { container } = render(
      <p>
        <LinkedText text="Follow us on https://instagram.com/conniem, or www.example.co.za. Thanks!" />
      </p>
    );
    expect(screen.getByRole("link", { name: "https://instagram.com/conniem" })).toHaveAttribute(
      "href",
      "https://instagram.com/conniem"
    );
    const www = screen.getByRole("link", { name: "www.example.co.za" });
    expect(www.getAttribute("href")).toMatch(/^https:\/\/www\.example\.co\.za\/?$/);
    expect(www).toHaveAttribute("rel", "noopener noreferrer nofollow");
    expect(container.textContent).toBe(
      "Follow us on https://instagram.com/conniem, or www.example.co.za. Thanks!"
    );
  });

  it("never links other schemes", () => {
    render(
      <p>
        <LinkedText text="javascript:alert(1) and ftp://files.example" />
      </p>
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});
