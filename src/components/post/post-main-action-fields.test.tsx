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
  it("reserves the selected third slot and removes duplicates when reordering", () => {
    render(<Form contactMethods={["call", "whatsapp", "form"]} />);
    fireEvent.change(screen.getByLabelText(/Third button/), { target: { value: "website" } });
    fireEvent.change(screen.getByLabelText(/Second button/), { target: { value: "enquiry" } });
    const order = () => Array.from(preview().querySelectorAll("span"), (item) => item.textContent);
    expect(order()).toEqual(["WhatsApp", "Send an enquiry", "Visit website"]);
    fireEvent.change(screen.getByLabelText(/Second button/), { target: { value: "website" } });
    expect(order()).toEqual(["WhatsApp", "Visit website", "Call"]);
    expect(screen.getByLabelText(/Third button/)).toHaveValue("");
  });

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

  it("falls back to the first way to reach the poster, as video mode does", () => {
    // WhatsApp (the Market default) is off: Call becomes the main button.
    render(<Form contactMethods={["call"]} />);
    expect(within(preview()).getByText("Call")).toBeInTheDocument();
    expect(within(preview()).queryByText("WhatsApp")).toBeNull();
  });

  it("falls back to the website when there is no number or enquiry form", () => {
    render(<Form contactMethods={[]} />);
    expect(within(preview()).getByText("Visit website")).toBeInTheDocument();
  });
});
