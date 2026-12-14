import { describe, expect, it } from "vitest";
import { buildFixtureSlides } from "@/app/dev/immersive/fixtures";
import type { FeedSlide } from "@/lib/feed/types";

import { primaryContact } from "@/lib/feed/primary-contact";

const base = buildFixtureSlides()[0]!;
function slide(revealable: { phone: boolean; whatsapp: boolean }): FeedSlide {
  return {
    ...base,
    contact: { ...base.contact, phone: null, whatsapp: null, revealable },
  } as FeedSlide;
}

describe("the video rail's contact button", () => {
  it("is WhatsApp, not Call, for an owner who only chose WhatsApp", () => {
    expect(primaryContact(slide({ phone: false, whatsapp: true }))).toMatchObject({
      kind: "reveal",
      via: "whatsapp",
      label: "WhatsApp",
    });
  });

  it("is Call for a phone-only owner and WhatsApp when they chose both", () => {
    expect(primaryContact(slide({ phone: true, whatsapp: false }))).toMatchObject({
      label: "Call",
    });
    expect(primaryContact(slide({ phone: true, whatsapp: true }))).toMatchObject({
      via: "whatsapp",
      label: "WhatsApp",
    });
  });

  it("is absent when there is no number to ask for", () => {
    expect(primaryContact(slide({ phone: false, whatsapp: false }))).toBeNull();
  });
});

describe("when the main button already offers WhatsApp or Call", () => {
  it("shows Call instead of a second WhatsApp, or nothing when there is no number", () => {
    expect(primaryContact(slide({ phone: true, whatsapp: true }), "whatsapp")).toMatchObject({
      via: "call",
      label: "Call",
    });
    expect(primaryContact(slide({ phone: false, whatsapp: true }), "whatsapp")).toBeNull();
  });

  it("shows WhatsApp instead of a second Call", () => {
    expect(primaryContact(slide({ phone: true, whatsapp: true }), "call")).toMatchObject({
      via: "whatsapp",
    });
    expect(primaryContact(slide({ phone: true, whatsapp: false }), "call")).toBeNull();
  });
});
