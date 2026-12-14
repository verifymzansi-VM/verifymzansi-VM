import type { FeedSlide } from "@/lib/feed/types";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";

/**
 * The quickest way to reach the owner, shown under views and like in both
 * viewers: WhatsApp whenever the owner offers it (many South Africans prefer
 * it to a call), else a phone call. A private seller's number is not in the
 * slide, so their button opens the details page, where it is revealed on tap.
 *
 * `skip` leaves out the way the post's main button already offers, so video
 * mode never shows WhatsApp (or Call) twice: with WhatsApp as the main button,
 * the side shows Call when there is a number, else nothing.
 */
export function primaryContact(slide: FeedSlide, skip?: "whatsapp" | "call") {
  const whatsapp =
    skip === "whatsapp" ? null : whatsappLink(slide.contact.whatsapp, slide.shareTitle, slide.href);
  if (whatsapp) return { kind: "whatsapp" as const, href: whatsapp };
  const phone =
    skip !== "call" && slide.contact.showPhoneButton ? contactPhone(slide.contact.phone) : null;
  if (phone) return { kind: "call" as const, href: `tel:${phone}`, phone };
  const revealable = slide.contact.revealable;
  const canWhatsApp = Boolean(revealable?.whatsapp) && skip !== "whatsapp";
  const canCall = Boolean(revealable?.phone) && skip !== "call";
  if (!canWhatsApp && !canCall) return null;
  const via = canWhatsApp ? ("whatsapp" as const) : ("call" as const);
  return {
    kind: "reveal" as const,
    href: `${slide.href}#contact`,
    via,
    label: via === "whatsapp" ? "WhatsApp" : "Call",
  };
}
