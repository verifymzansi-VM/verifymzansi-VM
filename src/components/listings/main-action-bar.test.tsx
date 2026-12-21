/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { resetRevealStoreForTests, supplyToken } from "@/lib/contact/reveal-store";
import { MainActionBar } from "./main-action-bar";
import { listingContactConfig } from "@/components/listings/contact-action-configs";

vi.mock("@/components/ui/turnstile-widget", () => ({ TurnstileWidget: () => null }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

afterEach(() => {
  resetRevealStoreForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = {
  who: "seller" as const,
  phone: "+27820000000",
  whatsapp: "https://wa.me/27820000000",
  revealable: null,
  contact: listingContactConfig("listing-1", "Bike"),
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
    render(
      <MainActionBar
        {...base}
        action="website"
        actionOrder={["call", "whatsapp"]}
        website="https://shop.example.co.za"
      />
    );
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
    expect(labels()).toEqual(["Buy tickets", "WhatsApp", "Call organiser"]);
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

  it("opens WhatsApp on the first tap for a private seller, the chat naming the post", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ phone: "+27821234567", whatsapp: "+27821234567" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: {} } as Window);
    render(
      <MainActionBar
        {...base}
        action="whatsapp"
        phone={null}
        whatsapp={null}
        revealable={{ phone: true, whatsapp: true }}
      />
    );
    // Both ways to reach the seller, each one tap: no "show the number" step.
    const buttons = screen.getAllByRole("button").map((el) => el.textContent?.trim());
    expect(buttons).toEqual(["WhatsApp", "Call seller"]);
    supplyToken("token");
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/contact/reveal",
      expect.objectContaining({
        body: JSON.stringify({
          targetType: "listing",
          targetId: "listing-1",
          turnstileToken: "token",
        }),
      })
    );
    const [href, target] = open.mock.calls[0];
    expect(target).toBe("_blank");
    expect(decodeURIComponent(String(href))).toContain(
      "https://wa.me/27821234567?text=Hi, I'm interested in Bike."
    );
    // The number is now in the bar as plain links.
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Call seller" })).toHaveAttribute(
        "href",
        "tel:+27821234567"
      )
    );
  });

  it("shows the number to tap when the check failed, with Try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "Too many requests" }) })
    );
    render(
      <MainActionBar
        {...base}
        action="call"
        phone={null}
        whatsapp={null}
        revealable={{ phone: true, whatsapp: false }}
      />
    );
    supplyToken("token");
    fireEvent.click(screen.getByRole("button", { name: "Call seller" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("never links an unsafe website", () => {
    render(<MainActionBar {...base} action="website" website="javascript:alert(1)" />);
    expect(labels()).toEqual(["Call seller", "WhatsApp"]);
  });
});
