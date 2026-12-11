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
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "#contact");
    expect(screen.queryByText(/Order now/i)).toBeNull();
  });

  it("names WhatsApp when it is the only protected number, and Contact when there are both", () => {
    const { rerender } = render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: false, whatsapp: true, email: false } })}
      />
    );
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "#contact");
    rerender(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: true, whatsapp: true, email: false } })}
      />
    );
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "#contact");
  });

  it("opens the enquiry form when the business shows no number but takes enquiries", () => {
    render(
      <StickyContactBar sharePath="/mzansi-business/biz-1" business={makeBiz()} enquiry={enquiry} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Send an enquiry" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Enquire about Test");
  });

  it("keeps Call and WhatsApp, not the enquiry, when numbers exist", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ phone: "+27611111111", whatsapp: "+27722222222" })}
        enquiry={enquiry}
      />
    );
    expect(screen.getByText("Call")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send an enquiry" })).toBeNull();
  });

  it("keeps the jump to the contact card when the numbers are protected", () => {
    render(
      <StickyContactBar
        sharePath="/mzansi-business/biz-1"
        business={makeBiz({ contact_available: { phone: true, whatsapp: false, email: false } })}
        enquiry={enquiry}
      />
    );
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "#contact");
    expect(screen.queryByRole("button", { name: "Send an enquiry" })).toBeNull();
  });
});
