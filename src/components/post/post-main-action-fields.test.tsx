import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  EMPTY_MAIN_ACTION,
  MainActionFields,
  type MainActionValues,
} from "./post-main-action-fields";

function Form({ contactMethods }: { contactMethods: string[] }) {
  const [value, setValue] = useState<MainActionValues>(EMPTY_MAIN_ACTION);
  return (
    <MainActionFields
      area="market"
      category="vehicles"
      value={value}
      onChange={setValue}
      channels={{ contactMethods, website: "https://shop.co.za" }}
    />
  );
}

const preview = () =>
  document.querySelector<HTMLElement>("[data-main-action-preview]") as HTMLElement;

describe("the bottom bar preview on the post form", () => {
  it("shows the default main button and the other contacts as icons, and follows the choice", () => {
    render(<Form contactMethods={["call", "whatsapp", "form"]} />);
    // Choose for me: WhatsApp is the Market default, so only the enquiry icon is beside it.
    expect(within(preview()).getByText("WhatsApp")).toBeInTheDocument();
    expect(within(preview()).getByText("Send an enquiry")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Visit website" }));
    expect(within(preview()).getByText("Visit website")).toBeInTheDocument();
    // WhatsApp is no longer the main button, so it shows as an icon.
    expect(within(preview()).getByText("WhatsApp")).toBeInTheDocument();
  });

  it("says the usual contact buttons show when no main button can work", () => {
    render(<Form contactMethods={["call"]} />);
    expect(within(preview()).getByText("Your usual contact buttons")).toBeInTheDocument();
  });
});
