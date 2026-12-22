"use client";

import type { ReactNode } from "react";
import { Globe, Loader2, MessageSquare, Phone, Ticket } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { StickyMobileBar } from "@/components/ui/sticky-mobile-bar";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import type { ContactActionConfig } from "@/components/listings/contact-action-types";
import { AREA_ACTIONS, orderedActions, type MainAction } from "@/lib/business/main-action";
import { ReachSheet, reachTarget, useReachOwner } from "@/components/contact/reach-owner";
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
 * outlined. Without a main button the bar keeps its usual order: Call, then
 * WhatsApp. A private seller's Call and WhatsApp fetch the number on the tap
 * and open the dialer or the chat at once.
 */
export function MainActionBar({
  action,
  actionOrder,
  who,
  phone,
  whatsapp,
  revealable,
  contact,
  enquiry,
  website,
  tickets,
}: {
  actionOrder?: unknown;
  action: MainAction | null;
  /** Who a call reaches: "seller" or "organiser". */
  who: "seller" | "organiser";
  /** The number for tel: (already +27…), or null when visitors must reveal it. */
  phone: string | null;
  /** The wa.me chat link, or null. */
  whatsapp: string | null;
  /** Which numbers a visitor can reveal (a private seller's are not in the page). */
  revealable: { phone: boolean; whatsapp: boolean } | null;
  /** The post, so a revealed number opens a chat that names it. */
  contact: ContactActionConfig;
  /** The poster takes enquiries through the form. */
  enquiry: ContactActionConfig | null;
  website?: string | null;
  tickets?: string | null;
}) {
  const callLabel = who === "seller" ? "Call seller" : "Call organiser";
  const reach = useReachOwner(
    !phone && !whatsapp && (revealable?.phone || revealable?.whatsapp)
      ? reachTarget(contact)
      : null,
    { armed: true, shareTitle: contact.shareTitle, sharePath: contact.sharePath }
  );
  const phoneHref = phone ? `tel:${phone}` : reach.href("call");
  const whatsappHref = whatsapp ?? reach.href("whatsapp");
  const canRevealCall = !phoneHref && !reach.numbers && Boolean(revealable?.phone);
  const canRevealWhatsapp = !whatsappHref && !reach.numbers && Boolean(revealable?.whatsapp);

  const callButton = (style: string) =>
    phoneHref ? (
      <a key="call" href={phoneHref} className={style}>
        <Phone className="h-4 w-4" aria-hidden="true" />
        {callLabel}
      </a>
    ) : canRevealCall ? (
      <button
        key="call"
        type="button"
        onClick={() => reach.reach("call")}
        aria-busy={reach.busy === "call"}
        data-contact-action="phone_click"
        className={style}
      >
        {reach.busy === "call" ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Phone className="h-4 w-4" aria-hidden="true" />
        )}
        {callLabel}
      </button>
    ) : null;
  const whatsappIcon = (style: string) => (
    <WhatsAppIcon
      className={cn("h-4 w-4", style === OUTLINED && "text-[#25D366]")}
      aria-hidden="true"
    />
  );
  const whatsappButton = (style: string) =>
    whatsappHref ? (
      <a key="whatsapp" href={whatsappHref} {...EXTERNAL} className={style}>
        {whatsappIcon(style)}
        WhatsApp
      </a>
    ) : canRevealWhatsapp ? (
      <button
        key="whatsapp"
        type="button"
        onClick={() => reach.reach("whatsapp")}
        aria-busy={reach.busy === "whatsapp"}
        data-contact-action="whatsapp_click"
        className={style}
      >
        {reach.busy === "whatsapp" ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          whatsappIcon(style)
        )}
        WhatsApp
      </button>
    ) : null;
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
  const actions: Partial<Record<MainAction, (style: string) => ReactNode>> = {
    call: callButton,
    whatsapp: whatsappButton,
    enquiry: enquiryButton,
    website: (style) =>
      webHref(website) && (
        <a key="website" href={webHref(website)!} {...EXTERNAL} className={style}>
          <Globe className="h-4 w-4" aria-hidden />
          Visit website
        </a>
      ),
    tickets: (style) =>
      webHref(tickets) && (
        <a key="tickets" href={webHref(tickets)!} {...EXTERNAL} className={style}>
          <Ticket className="h-4 w-4" aria-hidden />
          Buy tickets
        </a>
      ),
  };
  const options =
    action && actions[action]?.(OUTLINED)
      ? AREA_ACTIONS[who === "seller" ? "market" : "events"]
      : (Object.keys(actions) as MainAction[]);
  const available = options.filter((k) => actions[k]?.(OUTLINED));
  const buttons = orderedActions(action, actionOrder, available).map((a, i) =>
    actions[a]?.(i ? OUTLINED : a === "whatsapp" ? WHATSAPP : FILLED)
  );
  if (!buttons.some(Boolean)) return null;
  return (
    <>
      <StickyMobileBar>{buttons}</StickyMobileBar>
      <ReachSheet
        owner={reach}
        name={who === "seller" ? "the seller" : "the organiser"}
        revealable={revealable}
      />
    </>
  );
}
