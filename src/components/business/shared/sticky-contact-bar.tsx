"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import {
  CalendarDays,
  Globe,
  Loader2,
  MessageSquare,
  Phone,
  ShoppingBag,
  Smartphone,
} from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { StickyMobileBar } from "@/components/ui/sticky-mobile-bar";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import type { ContactActionConfig } from "@/components/listings/contact-action-types";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";
import { safeExternalHref } from "@/lib/utils/sanitize-html";
import { cn } from "@/lib/utils";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import type { MainAction } from "@/lib/business/main-action";
import { ReachSheet, useReachOwner } from "@/components/contact/reach-owner";

interface StickyContactBarProps {
  business: BusinessDetailRecord;
  /** The page path, so a WhatsApp chat starts with the post's name and link. */
  sharePath: string;
  /** The business's own booking page: then the bar's one filled button. */
  booking?: { url: string; label: string } | null;
  /** The business accepts enquiries: without a number, the bar opens the enquiry form. */
  enquiry?: ContactActionConfig | null;
  /** The poster's chosen main button; used when the post has what it needs. */
  mainAction?: MainAction | null;
  /** The poster's app store links, for "Get the app". */
  apps?: { appStore: string | null; playStore: string | null } | null;
  /** The business's order page, for "Order online". */
  order?: string | null;
}

const BASE =
  "flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold shadow-lg transition-all duration-200 hover:-translate-y-px";
const FILLED = cn(BASE, "bg-primary text-primary-foreground active:bg-primary/90");
const WHATSAPP = cn(BASE, "bg-green-500 text-white active:bg-green-600");
const OUTLINED = cn(BASE, "border border-primary bg-background text-primary active:bg-muted");
const EXTERNAL = { target: "_blank", rel: "noopener noreferrer nofollow ugc" } as const;

/** Only an http(s) page becomes a link: never a javascript: or data: address. */
function webHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const href = safeExternalHref(url);
  return /^https?:\/\//i.test(href) ? href : null;
}

const noSubscription = () => () => {};

/**
 * iPhones and iPads get the App Store; everyone else Google Play. The server
 * page has no phone to ask, so it starts with Google Play.
 */
function useApplePhone(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => /iPhone|iPad|iPod/i.test(navigator.userAgent),
    () => false
  );
}

/**
 * Floating contact bar fixed at the bottom of the screen on mobile. Every
 * label says what the button does: a call says "Call", a booking link opens
 * the booking page. The poster's chosen main button comes first and filled
 * when the post has what it needs; otherwise a booking page is the filled
 * button, then the contact options. Hidden on desktop (lg+) where the sidebar
 * contact card is visible.
 */
export function StickyContactBar({
  business,
  sharePath,
  booking = null,
  enquiry = null,
  mainAction = null,
  apps = null,
  order = null,
}: StickyContactBarProps) {
  const apple = useApplePhone();
  // Normalise to +27… so local "082…" numbers still produce working tel:/wa.me links.
  const ownPhone = contactPhone(business.phone);
  const ownWhatsapp = whatsappLink(business.whatsapp, business.business_name, sharePath);
  const available = business.contact_available;
  // A number the business keeps out of the page: fetched on the tap, then the
  // dialer or the chat opens at once.
  const reach = useReachOwner(
    !ownPhone && !ownWhatsapp && (available?.phone || available?.whatsapp)
      ? { targetType: "business", targetId: business.id }
      : null,
    { armed: true, shareTitle: business.business_name, sharePath }
  );
  const phone = ownPhone ?? reach.href("call")?.slice(4) ?? null;
  const whatsapp = ownWhatsapp ?? reach.href("whatsapp");
  const canRevealCall = !phone && !reach.numbers && Boolean(available?.phone);
  const canRevealWhatsapp = !whatsapp && !reach.numbers && Boolean(available?.whatsapp);
  const revealTrigger = (
    channel: "call" | "whatsapp",
    style: string,
    icon: ReactNode,
    label: string
  ) => (
    <button
      key={channel}
      type="button"
      onClick={() => reach.reach(channel)}
      aria-busy={reach.busy === channel}
      data-contact-action={channel === "whatsapp" ? "whatsapp_click" : "phone_click"}
      className={style}
    >
      {reach.busy === channel ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        icon
      )}
      {label}
    </button>
  );
  const bookingHref = webHref(booking?.url);
  const websiteHref = webHref(business.website);
  const orderHref = webHref(order);
  const appHref = webHref(
    apple ? (apps?.appStore ?? apps?.playStore) : (apps?.playStore ?? apps?.appStore)
  );

  /** An outside page; `action` counts the tap as its own kind (booking, ordering, the app). */
  const link = (href: string, icon: ReactNode, label: string, style: string, action?: string) => (
    <a key={label} href={href} {...EXTERNAL} data-contact-action={action} className={style}>
      {icon}
      {label}
    </a>
  );
  const bookingButton = (style: string) =>
    bookingHref
      ? link(
          bookingHref,
          <CalendarDays className="h-4 w-4" aria-hidden="true" />,
          booking?.label ?? "Book online",
          style,
          "booking_click"
        )
      : null;
  const callButton = (style: string) =>
    phone ? (
      <a key="call" href={`tel:${phone}`} className={style}>
        <Phone className="h-4 w-4" aria-hidden="true" />
        Call
      </a>
    ) : canRevealCall ? (
      revealTrigger("call", style, <Phone className="h-4 w-4" aria-hidden="true" />, "Call")
    ) : null;
  const whatsappButton = (style: string) =>
    whatsapp ? (
      <a key="whatsapp" href={whatsapp} {...EXTERNAL} className={style}>
        <WhatsAppIcon className="h-4 w-4" aria-hidden="true" />
        WhatsApp
      </a>
    ) : canRevealWhatsapp ? (
      revealTrigger(
        "whatsapp",
        style,
        <WhatsAppIcon className="h-4 w-4" aria-hidden="true" />,
        "WhatsApp"
      )
    ) : null;
  // No number to show: the bar opens the same enquiry form as the contact card.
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
  /** Call and WhatsApp (or the reveal, or the enquiry form when there is no number). */
  const contactButtons = (style: (kind: "call" | "whatsapp") => string): ReactNode[] => {
    const both = [callButton(style("call")), whatsappButton(style("whatsapp"))];
    return both.some(Boolean) ? both : [enquiryButton(style("call"))];
  };

  let buttons: ReactNode[] = [];
  switch (mainAction) {
    case "booking":
    case "website":
    case "order":
    case "app": {
      const main =
        mainAction === "booking"
          ? bookingButton(FILLED)
          : mainAction === "order"
            ? orderHref &&
              link(
                orderHref,
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />,
                "Order online",
                FILLED,
                "order_click"
              )
            : mainAction === "website"
              ? websiteHref &&
                link(
                  websiteHref,
                  <Globe className="h-4 w-4" aria-hidden="true" />,
                  "Visit website",
                  FILLED
                )
              : appHref &&
                link(
                  appHref,
                  <Smartphone className="h-4 w-4" aria-hidden="true" />,
                  "Get the app",
                  FILLED,
                  "app_click"
                );
      if (main) buttons = [main, ...contactButtons(() => OUTLINED)];
      break;
    }
    case "call": {
      const main = callButton(FILLED);
      if (main) buttons = [main, whatsappButton(OUTLINED)];
      break;
    }
    case "whatsapp": {
      const main = whatsappButton(WHATSAPP);
      if (main) buttons = [main, callButton(OUTLINED)];
      break;
    }
    case "enquiry": {
      const main = enquiryButton(FILLED);
      if (main) buttons = [main, callButton(OUTLINED), whatsappButton(OUTLINED)];
      break;
    }
  }
  if (!buttons.some(Boolean)) {
    // No choice, or the chosen button cannot work: a booking page is the
    // filled button, then the contact options.
    const secondary = Boolean(bookingHref);
    buttons = [
      bookingButton(FILLED),
      ...contactButtons((kind) => (secondary ? OUTLINED : kind === "whatsapp" ? WHATSAPP : FILLED)),
    ];
  }

  if (!buttons.some(Boolean)) return null;
  return (
    <>
      <StickyMobileBar>{buttons}</StickyMobileBar>
      <ReachSheet owner={reach} name={business.business_name} revealable={available ?? null} />
    </>
  );
}
