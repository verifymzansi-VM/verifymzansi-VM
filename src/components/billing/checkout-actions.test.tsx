/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CheckoutActions } from "./checkout-actions";

function actions(props: Partial<React.ComponentProps<typeof CheckoutActions>> = {}) {
  return (
    <CheckoutActions
      notes={<input type="checkbox" id="consent" aria-label="Consent" />}
      error={null}
      action={<button type="button">Pay</button>}
      {...props}
    >
      <a href="/pricing">Back to pricing</a>
    </CheckoutActions>
  );
}

describe("CheckoutActions", () => {
  it("pins only the button and its error; consent and links scroll with the page", () => {
    render(actions({ error: <p role="alert">Try again</p> }));
    const bar = screen.getByTestId("checkout-pay-bar");
    expect(bar.className).toMatch(/sticky/);
    expect(within(bar).getByRole("button", { name: "Pay" })).toBeInTheDocument();
    expect(within(bar).getByRole("alert")).toBeInTheDocument();
    expect(within(bar).queryByRole("checkbox")).toBeNull();
    expect(within(bar).queryByRole("link")).toBeNull();
  });

  it("says the consent is missing and leads to it, without ticking it", () => {
    const { rerender } = render(actions({ missingConsentId: "consent" }));
    fireEvent.click(screen.getByRole("button", { name: "Tick the consent box to continue" }));
    expect(screen.getByRole("checkbox")).toHaveFocus();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    rerender(actions());
    expect(screen.queryByRole("button", { name: /Tick the consent box/ })).toBeNull();
  });

  it("pins nothing when the order cannot go on, and shows no bar without a button", () => {
    const { rerender } = render(actions({ pinned: false }));
    expect(screen.getByTestId("checkout-pay-bar").className).not.toMatch(/sticky/);
    rerender(actions({ action: null }));
    expect(screen.queryByTestId("checkout-pay-bar")).toBeNull();
  });
});
