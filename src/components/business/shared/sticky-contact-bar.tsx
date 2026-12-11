"use client";

import type { ReactNode } from "react";
import { CalendarDays, MessageSquare, Phone } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { StickyMobileBar } from "@/components/ui/sticky-mobile-bar";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import type { ContactActionConfig } from "@/components/listings/contact-action-types";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";
import { safeExternalHref } from "@/lib/utils/sanitize-html";
import { cn } from "@/lib/utils";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";

interface StickyContactBarProps {
  business: BusinessDetailRecord;
  /** The page path, so a WhatsApp chat starts with the post's name and link. */
  sharePath: string;
  /** The business's own booking page: then the bar's one filled button. */
  booking?: { url: string; label: string } | null;
  /** The business accepts enquiries: without a number, the bar opens the enquiry form. */
  enquiry?: ContactActionConfig | null;
}

const BASE =
  "flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold shadow-lg transition-all duration-200 hover:-translate-y-px";
const FILLED = cn(BASE, "bg-primary text-primary-foreground active:bg-primary/90");
const WHATSAPP = cn(BASE, "bg-green-500 text-white active:bg-green-600");
const OUTLINED = cn(BASE, "border border-primary bg-background text-primary active:bg-muted");

/**
 * Floating contact bar fixed at the bottom of the screen on mobile. Every
 * label says what the button does: a call says "Call", a booking link opens
 * the booking page. With a booking page, that is the one filled button.
 * Hidden on desktop (lg+) where the sidebar contact card is visible.
 */
export function StickyContactBar({
  business,
  sharePath,
  booking = null,
  enquiry = null,
}: StickyContactBarProps) {
  // Normalise to +27… so local "082…" numbers still produce working tel:/wa.me links.
  const phone = contactPhone(business.phone);
  const whatsapp = whatsappLink(business.whatsapp, business.business_name, sharePath);
  // Only an http(s) page becomes a link: never a javascript: or data: address.
  const bookingHref = booking ? safeExternalHref(booking.url) : "#";
  const showBooking = booking !== null && /^https?:\/\//i.test(bookingHref);
  const secondary = showBooking;

  const bookingButton = showBooking ? (
    <a href={bookingHref} target="_blank" rel="noopener noreferrer nofollow ugc" className={FILLED}>
      <CalendarDays className="h-4 w-4" aria-hidden="true" />
      {booking?.label}
    </a>
  ) : null;

  let contact: ReactNode = null;
  if (phone || whatsapp) {
    contact = (
      <>
        {phone && (
          <a href={`tel:${phone}`} className={secondary ? OUTLINED : FILLED}>
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call
          </a>
        )}
        {whatsapp && (
          <a
            href={whatsapp}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className={secondary ? OUTLINED : WHATSAPP}
          >
            <WhatsAppIcon className="h-4 w-4" aria-hidden="true" />
            WhatsApp
          </a>
        )}
      </>
    );
  } else if (business.contact_available?.phone || business.contact_available?.whatsapp) {
    // The numbers are shown on request in the contact card: name what is there.
    const available = business.contact_available;
    const whatsappOnly = available.whatsapp && !available.phone;
    contact = (
      <a href="#contact" className={secondary ? OUTLINED : whatsappOnly ? WHATSAPP : FILLED}>
        {whatsappOnly ? (
          <WhatsAppIcon className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Phone className="h-4 w-4" aria-hidden="true" />
        )}
        {whatsappOnly ? "WhatsApp" : available.whatsapp ? "Contact" : "Call"}
      </a>
    );
  } else if (enquiry) {
    // No number to show: the bar opens the same enquiry form as the contact card.
    contact = (
      <ContentEnquiryAction
        config={enquiry}
        renderTrigger={(open) => (
          <button type="button" onClick={open} className={secondary ? OUTLINED : FILLED}>
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            Send an enquiry
          </button>
        )}
      />
    );
  }

  if (!bookingButton && !contact) return null;
  return (
    <StickyMobileBar>
      {bookingButton}
      {contact}
    </StickyMobileBar>
  );
}
