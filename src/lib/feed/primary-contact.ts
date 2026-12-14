import type { FeedSlide } from "@/lib/feed/types";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";

/**
 * The quickest way to reach the owner, shown under views and like in both
 * viewers: WhatsApp whenever the owner offers it (many South Africans prefer
 * it to a call), else a phone call. A private seller's number is not in the
 * slide, so their button opens the details page, where it is revealed on tap.
 */
export function primaryContact(slide: FeedSlide) {
  const whatsapp = whatsappLink(slide.contact.whatsapp, slide.shareTitle, slide.href);
  if (whatsapp) return { kind: "whatsapp" as const, href: whatsapp };
  const phone = slide.contact.showPhoneButton ? contactPhone(slide.contact.phone) : null;
  if (phone) return { kind: "call" as const, href: `tel:${phone}`, phone };
  const revealable = slide.contact.revealable;
  if (!revealable?.phone && !revealable?.whatsapp) return null;
  const via = revealable.whatsapp ? ("whatsapp" as const) : ("call" as const);
  return {
    kind: "reveal" as const,
    href: `${slide.href}#contact`,
    via,
    label: via === "whatsapp" ? "WhatsApp" : "Call",
  };
}
