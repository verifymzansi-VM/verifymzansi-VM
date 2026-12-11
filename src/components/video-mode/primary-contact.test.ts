import { describe, expect, it, vi } from "vitest";
import { buildFixtureSlides } from "@/app/dev/immersive/fixtures";
import type { FeedSlide } from "@/lib/feed/types";

vi.mock("@/components/listings/content-like-button", () => ({ ContentLikeButton: () => null }));
import { primaryContact } from "./video-mode-rails";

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

  it("is Call for a phone-only owner and Contact when they chose both", () => {
    expect(primaryContact(slide({ phone: true, whatsapp: false }))).toMatchObject({
      label: "Call",
    });
    expect(primaryContact(slide({ phone: true, whatsapp: true }))).toMatchObject({
      label: "Contact",
    });
  });

  it("is absent when there is no number to ask for", () => {
    expect(primaryContact(slide({ phone: false, whatsapp: false }))).toBeNull();
  });
});
