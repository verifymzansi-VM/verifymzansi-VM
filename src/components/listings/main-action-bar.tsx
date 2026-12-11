"use client";

import type { ReactNode } from "react";
import { Globe, MessageSquare, Phone, Ticket } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { StickyMobileBar } from "@/components/ui/sticky-mobile-bar";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import type { ContactActionConfig } from "@/components/listings/contact-action-types";
import type { MainAction } from "@/lib/business/main-action";
import { safeExternalHref } from "@/lib/utils/sanitize-html";
import { cn } from "@/lib/utils";

const BASE =
  "flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold";
const FILLED = cn(BASE, "bg-primary text-primary-foreground active:bg-primary/90");
const WHATSAPP = cn(BASE, "bg-green-500 text-white active:bg-green-600");
const OUTLINED = cn(BASE, "border border-input bg-background text-foreground active:bg-muted");
const EXTERNAL = { target: "_blank", rel: "noopener noreferrer nofollow ugc" } as const;

/** Only an http(s) page becomes a link: never a javascript: or data: address. */
function webHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const href = safeExternalHref(url);
  return /^https?:\/\//i.test(href) ? href : null;
}

/**
 * The phone's bottom bar on a Market listing or an event. The poster's main
 * button (already checked: their choice or the area's default, and the post
 * has what it needs) comes first and filled; the other ways to reach them are
 * outlined. Without a main button the bar keeps its usual order: show the
 * number, Call, WhatsApp.
 */
export function MainActionBar({
  action,
  who,
  phone,
  whatsapp,
  revealable,
  enquiry,
  website,
  tickets,
}: {
  action: MainAction | null;
  /** Who a call reaches: "seller" or "organiser". */
  who: "seller" | "organiser";
  /** The number for tel: (already +27…), or null when visitors must reveal it. */
  phone: string | null;
  /** The wa.me chat link, or null. */
  whatsapp: string | null;
  /** Which numbers a visitor can reveal in the contact card. */
  revealable: { phone: boolean; whatsapp: boolean } | null;
  /** The poster takes enquiries through the form. */
  enquiry: ContactActionConfig | null;
  website?: string | null;
  tickets?: string | null;
}) {
  const callLabel = who === "seller" ? "Call seller" : "Call organiser";
  const contactLabel = who === "seller" ? "Contact seller" : "Contact organiser";

  const callButton = (style: string) =>
    phone ? (
      <a key="call" href={`tel:${phone}`} className={style}>
        <Phone className="h-4 w-4" aria-hidden="true" />
        {callLabel}
      </a>
    ) : null;
  const whatsappButton = (style: string) =>
    whatsapp ? (
      <a key="whatsapp" href={whatsapp} {...EXTERNAL} className={style}>
        <WhatsAppIcon
          className={cn("h-4 w-4", style === OUTLINED && "text-[#25D366]")}
          aria-hidden="true"
        />
        WhatsApp
      </a>
    ) : null;
  // The numbers are shown on request in the contact card.
  const revealButton = (style: string, label: string, icon: "phone" | "whatsapp" = "phone") => (
    <a key="reveal" href="#contact" className={style}>
      {icon === "whatsapp" ? (
        <WhatsAppIcon className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Phone className="h-4 w-4" aria-hidden="true" />
      )}
      {label}
    </a>
  );
  const enquiryButton = (style: string) =>
    enquiry ? (
      <ContentEnquiryAction
        key="enquiry"
        config={enquiry}
        renderTrigger={(open) => (
          <button type="button" onClick={open} className={style}>
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            Send an enquiry
          </button>
        )}
      />
    ) : null;
  const link = (href: string | null, icon: ReactNode, label: string) =>
    href ? (
      <a key={label} href={href} {...EXTERNAL} className={FILLED}>
        {icon}
        {label}
      </a>
    ) : null;
  /** Call and WhatsApp outlined, or one outlined "show the number" button. */
  const outlinedContacts = (): ReactNode[] =>
    phone || whatsapp
      ? [callButton(OUTLINED), whatsappButton(OUTLINED)]
      : revealable && (revealable.phone || revealable.whatsapp)
        ? [revealButton(OUTLINED, contactLabel)]
        : [];

  let buttons: ReactNode[] = [];
  switch (action) {
    case "whatsapp": {
      const main =
        whatsappButton(WHATSAPP) ??
        (revealable?.whatsapp ? revealButton(WHATSAPP, "WhatsApp", "whatsapp") : null);
      if (main) buttons = [main, phone ? callButton(OUTLINED) : null];
      break;
    }
    case "call": {
      const main =
        callButton(FILLED) ?? (revealable?.phone ? revealButton(FILLED, callLabel) : null);
      if (main) buttons = [main, whatsappButton(OUTLINED)];
      break;
    }
    case "enquiry": {
      const main = enquiryButton(FILLED);
      if (main) buttons = [main, ...outlinedContacts()];
      break;
    }
    case "website": {
      const main = link(
        webHref(website),
        <Globe className="h-4 w-4" aria-hidden="true" />,
        "Visit website"
      );
      if (main) buttons = [main, ...outlinedContacts()];
      break;
    }
    case "tickets": {
      const main = link(
        webHref(tickets),
        <Ticket className="h-4 w-4" aria-hidden="true" />,
        "Buy tickets"
      );
      if (main) buttons = [main, ...outlinedContacts()];
      break;
    }
  }
  if (!buttons.some(Boolean)) {
    // No main button: show the number, then Call, then WhatsApp. Only the
    // first is filled.
    const reveal =
      !phone && !whatsapp && revealable && (revealable.phone || revealable.whatsapp)
        ? revealButton(FILLED, contactLabel)
        : null;
    buttons = [
      reveal,
      callButton(reveal ? OUTLINED : FILLED),
      whatsappButton(reveal || phone ? OUTLINED : FILLED),
    ];
  }

  if (!buttons.some(Boolean)) return null;
  return <StickyMobileBar>{buttons}</StickyMobileBar>;
}
