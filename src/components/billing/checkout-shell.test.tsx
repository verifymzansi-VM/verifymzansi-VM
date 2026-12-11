import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CheckoutShell } from "./checkout-shell";

describe("CheckoutShell", () => {
  it("shows Ozow's logo beside Secure checkout, not as a link", () => {
    render(
      <CheckoutShell>
        <p>card</p>
      </CheckoutShell>
    );

    const logo = screen.getByRole("img", { name: "Ozow" });
    expect(logo).toHaveAttribute("src", "/images/partners/ozow-logo.png");
    expect(logo.closest("a")).toBeNull();
    expect(screen.getByText("Secure checkout by")).toBeInTheDocument();
  });
});
