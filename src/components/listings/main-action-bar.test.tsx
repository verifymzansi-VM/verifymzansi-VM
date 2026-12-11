/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import { MainActionBar } from "./main-action-bar";
import { listingContactConfig } from "@/components/listings/contact-action-configs";

vi.mock("@/components/ui/turnstile-widget", () => ({ TurnstileWidget: () => null }));

const base = {
  who: "seller" as const,
  phone: "+27820000000",
  whatsapp: "https://wa.me/27820000000",
  revealable: null,
  enquiry: null,
};
const labels = () => screen.getAllByRole("link").map((el) => el.textContent?.trim());

describe("MainActionBar", () => {
  it("renders nothing without a way to make contact", () => {
    const { container } = render(
      <MainActionBar {...base} action={null} phone={null} whatsapp={null} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("keeps the usual order without a main button", () => {
    render(<MainActionBar {...base} action={null} />);
    expect(labels()).toEqual(["Call seller", "WhatsApp"]);
  });

  it("puts WhatsApp first for the Market default", () => {
    render(<MainActionBar {...base} action="whatsapp" />);
    expect(labels()).toEqual(["WhatsApp", "Call seller"]);
  });

  it("puts Visit website first, then the contacts", () => {
    render(<MainActionBar {...base} action="website" website="https://shop.example.co.za" />);
    expect(labels()).toEqual(["Visit website", "Call seller", "WhatsApp"]);
    expect(screen.getByRole("link", { name: "Visit website" })).toHaveAttribute(
      "href",
      "https://shop.example.co.za"
    );
  });

  it("puts Buy tickets first on an event", () => {
    render(
      <MainActionBar
        {...base}
        who="organiser"
        action="tickets"
        tickets="https://tickets.example.co.za"
      />
    );
    expect(labels()).toEqual(["Buy tickets", "Call organiser", "WhatsApp"]);
  });

  it("opens the enquiry form first when chosen", () => {
    render(
      <MainActionBar
        {...base}
        action="enquiry"
        enquiry={listingContactConfig("listing-1", "Bike")}
      />
    );
    expect(screen.getByRole("button", { name: "Send an enquiry" })).toBeInTheDocument();
  });

  it("names the hidden number by the main button", () => {
    render(
      <MainActionBar
        {...base}
        action="whatsapp"
        phone={null}
        whatsapp={null}
        revealable={{ phone: true, whatsapp: true }}
      />
    );
    expect(labels()).toEqual(["WhatsApp"]);
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "#contact");
  });

  it("never links an unsafe website", () => {
    render(<MainActionBar {...base} action="website" website="javascript:alert(1)" />);
    expect(labels()).toEqual(["Call seller", "WhatsApp"]);
  });
});
