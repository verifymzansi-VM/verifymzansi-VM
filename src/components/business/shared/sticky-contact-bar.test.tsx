/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { StickyContactBar } from "./sticky-contact-bar";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import { businessContactConfig } from "@/components/listings/contact-action-configs";

vi.mock("@/components/ui/turnstile-widget", () => ({ TurnstileWidget: () => null }));

const enquiry = businessContactConfig("biz-1", "Test", "/mzansi-business/biz-1");

function makeBiz(overrides: Partial<BusinessDetailRecord> = {}): BusinessDetailRecord {
  return {
    id: "biz-1",
    business_name: "Test",
    phone: null,
    whatsapp: null,
    ...overrides,
  } as unknown as BusinessDetailRecord;
}

describe("StickyContactBar", () => {
  it("renders nothing when no phone and no whatsapp", () => {
    const { container } = render(
      <StickyContactBar sharePath="/mzansi-business/biz-1" business={makeBiz()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders call button when phone is provided", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27821234567" })}
      />
    );
    expect(screen.getByText("Call")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Call/i })).toHaveAttribute("href", "tel:+27821234567");
  });

  it("renders whatsapp button when whatsapp is provided", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ whatsapp: "+27787654321" })}
      />
    );
    expect(screen.getByText("WhatsApp")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /WhatsApp/i })).toHaveAttribute(
      "href",
      "https://wa.me/27787654321?text=" +
        encodeURIComponent(
          "Hi, I'm interested in Test. https://verifymzansi.com/mzansi-business/biz-1"
        )
    );
  });

  it("normalises local-format numbers into working tel and wa.me links", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "082 123 4567", whatsapp: "0821234567" })}
      />
    );
    expect(screen.getByRole("link", { name: /Call/i })).toHaveAttribute("href", "tel:+27821234567");
    expect(screen.getByRole("link", { name: /WhatsApp/i })).toHaveAttribute(
      "href",
      "https://wa.me/27821234567?text=" +
        encodeURIComponent(
          "Hi, I'm interested in Test. https://verifymzansi.com/mzansi-business/biz-1"
        )
    );
  });

  it("renders nothing when the stored numbers are not valid SA mobiles", () => {
    const { container } = render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "12345", whatsapp: "abc" })}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders both buttons when both contacts exist", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27611111111", whatsapp: "+27722222222" })}
      />
    );
    expect(screen.getByText("Call")).toBeInTheDocument();
    expect(screen.getByText("WhatsApp")).toBeInTheDocument();
  });

  it("makes the booking page the one filled button, with a call beside it outlined", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27611111111" })}
        booking={{ url: "https://book.example.co.za/test", label: "Book online" }}
      />
    );
    const book = screen.getByRole("link", { name: "Book online" });
    expect(book).toHaveAttribute("href", "https://book.example.co.za/test");
    expect(book).toHaveAttribute("target", "_blank");
    expect(book.className).toContain("bg-primary");
    expect(screen.getByRole("link", { name: "Call" }).className).not.toContain("bg-primary");
  });

  it("never turns a non-web booking address into a button", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27611111111" })}
        booking={{ url: "javascript:alert(1)", label: "Book online" }}
      />
    );
    expect(screen.queryByRole("link", { name: "Book online" })).toBeNull();
    expect(screen.getByRole("link", { name: "Call" }).className).toContain("bg-primary");
  });

  it("shows a booking page even when the business has no other contact", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz()}
        booking={{ url: "https://book.example.co.za/test", label: "Book Now" }}
      />
    );
    expect(screen.getByRole("link", { name: "Book Now" })).toBeInTheDocument();
  });

  it("never puts a category word such as Order now on a phone call", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: true, whatsapp: false, email: false } })}
      />
    );
    // A protected number: Call fetches it on the tap and opens the dialer.
    expect(screen.getByRole("button", { name: "Call" })).toHaveAttribute(
      "data-contact-action",
      "phone_click"
    );
    expect(screen.queryByText(/Order now/i)).toBeNull();
  });

  it("offers WhatsApp alone when it is the only protected number, and both when there are both", () => {
    const { rerender } = render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: false, whatsapp: true, email: false } })}
      />
    );
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["WhatsApp"]);
    rerender(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: true, whatsapp: true, email: false } })}
      />
    );
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["Call", "WhatsApp"]);
  });

  it("opens the enquiry form when the business shows no number but takes enquiries", () => {
    render(
      <StickyContactBar sharePath="/mzansi-business/biz-1" business={makeBiz()} enquiry={enquiry} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Send an enquiry" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Enquire about Test");
  });

  it("keeps enquiry available as a third action alongside both numbers", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27611111111", whatsapp: "+27722222222" })}
        enquiry={enquiry}
      />
    );
    expect(screen.getByText("Call")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send an enquiry" })).toBeInTheDocument();
  });

  it("offers the protected number's Call before the enquiry form", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: true, whatsapp: false, email: false } })}
        enquiry={enquiry}
      />
    );
    expect(screen.getByRole("button", { name: "Call" })).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual([
      "Call",
      "Send an enquiry",
    ]);
  });
});

describe("StickyContactBar with the poster's main button", () => {
  const path = "/mzansi-business/biz-1";
  const names = () => screen.getAllByRole("link").map((link) => link.textContent);

  it("puts WhatsApp first and filled when the poster chose it", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "+27821234567", whatsapp: "+27821234567" })}
        mainAction="whatsapp"
      />
    );
    expect(names()).toEqual(["WhatsApp", "Call"]);
    expect(screen.getByRole("link", { name: "WhatsApp" }).className).toContain("bg-green-500");
    expect(screen.getByRole("link", { name: "Call" }).className).toContain("border-primary");
  });

  it("puts Call first when the poster chose it, even with a booking page", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({
          phone: "+27821234567",
          whatsapp: "+27821234567",
          category_details: { action_order: ["whatsapp", "booking"] },
        })}
        booking={{ url: "https://book.example.co.za", label: "Book online" }}
        mainAction="call"
      />
    );
    expect(names()).toEqual(["Call", "WhatsApp", "Book online"]);
    expect(screen.getByRole("link", { name: "Call" }).className).toContain("bg-primary");
  });

  it("opens the website as the main button", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "+27821234567", website: "https://example.co.za" })}
        mainAction="website"
      />
    );
    expect(names()).toEqual(["Visit website", "Call"]);
    expect(screen.getByRole("link", { name: "Visit website" })).toHaveAttribute(
      "href",
      "https://example.co.za"
    );
  });

  it("puts Order online first with the order link, else keeps the usual buttons", () => {
    const { unmount } = render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "0821234567" })}
        mainAction="order"
        order="https://order.example.co.za"
      />
    );
    expect(screen.getAllByRole("link")[0]).toHaveTextContent("Order online");
    expect(screen.getByRole("link", { name: "Order online" })).toHaveAttribute(
      "href",
      "https://order.example.co.za"
    );
    expect(screen.getByRole("link", { name: "Order online" })).toHaveAttribute(
      "data-contact-action",
      "order_click"
    );
    unmount();
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "0821234567" })}
        mainAction="order"
      />
    );
    expect(screen.queryByRole("link", { name: "Order online" })).toBeNull();
    expect(screen.getByRole("link", { name: "Call" })).toBeInTheDocument();
  });

  it("links Get the app to Google Play, or the App Store when that is the only one", () => {
    const { unmount } = render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz()}
        mainAction="app"
        apps={{
          appStore: "https://apps.apple.com/za/app/demo/id123",
          playStore: "https://play.google.com/store/apps/details?id=za.demo",
        }}
      />
    );
    expect(screen.getByRole("link", { name: "Get the app" })).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=za.demo"
    );
    expect(screen.getByRole("link", { name: "Get the app" })).toHaveAttribute(
      "data-contact-action",
      "app_click"
    );
    unmount();
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz()}
        mainAction="app"
        apps={{ appStore: "https://apps.apple.com/za/app/demo/id123", playStore: null }}
      />
    );
    expect(screen.getByRole("link", { name: "Get the app" })).toHaveAttribute(
      "href",
      "https://apps.apple.com/za/app/demo/id123"
    );
  });

  it("puts the poster's choice first for a protected number, Call beside it", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ contact_available: { phone: true, whatsapp: true, email: false } })}
        mainAction="whatsapp"
      />
    );
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["WhatsApp", "Call"]);
    expect(screen.getByRole("button", { name: "WhatsApp" }).className).toContain("bg-green-500");
  });

  it("opens the enquiry form first when the poster chose it", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "+27821234567" })}
        enquiry={enquiry}
        mainAction="enquiry"
      />
    );
    expect(screen.getByRole("button", { name: "Send an enquiry" }).className).toContain(
      "bg-primary"
    );
    expect(names()).toEqual(["Call"]);
  });

  it("falls back to the usual buttons when the chosen one cannot work", () => {
    render(
      <StickyContactBar
        sharePath={path}
        business={makeBiz({ phone: "+27821234567" })}
        booking={{ url: "https://book.example.co.za", label: "Book online" }}
        mainAction="website"
      />
    );
    expect(names()).toEqual(["Book online", "Call"]);
  });
});
