import { mapPinHref } from "@/lib/utils/map-pin";
import type { ComponentType, SVGProps } from "react";
import { MapPin, CalendarCheck, Globe, ShoppingBag, Smartphone, Ticket } from "lucide-react";
import {
  FacebookBrandIcon,
  InstagramBrandIcon,
  TikTokBrandIcon,
  XBrandIcon,
  YouTubeBrandIcon,
} from "@/components/icons/social-brand-icons";
import { safeExternalHref } from "@/lib/utils/sanitize-html";

type LinkKey = "website" | "facebook" | "instagram" | "tiktok" | "youtube" | "twitter";

const LINKS: { key: LinkKey; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  { key: "website", label: "Website", icon: Globe },
  { key: "facebook", label: "Facebook", icon: FacebookBrandIcon },
  { key: "instagram", label: "Instagram", icon: InstagramBrandIcon },
  { key: "tiktok", label: "TikTok", icon: TikTokBrandIcon },
  { key: "youtube", label: "YouTube", icon: YouTubeBrandIcon },
  { key: "twitter", label: "X", icon: XBrandIcon },
];

/** The safe, filled links of a post, in display order. */
export function postLinkItems(
  website: string | null | undefined,
  social: Record<string, string | null | undefined> | null | undefined
) {
  const values: Partial<Record<LinkKey, string | null | undefined>> = { ...social, website };
  return LINKS.flatMap((link) => {
    const href = values[link.key] ? safeExternalHref(String(values[link.key])) : undefined;
    return href && href !== "#" ? [{ ...link, href }] : [];
  });
}

/** The one links block every post page shows: website and social links as tappable buttons. */
export function PostLinks({
  website,
  social,
  title = "Links",
}: {
  website?: string | null;
  social?: Record<string, string | null | undefined> | null;
  title?: string;
}) {
  const items = postLinkItems(website, social);
  if (items.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {items.map(({ key, label, icon: Icon, href }) => (
          <li key={key} className={key === "website" ? "basis-full" : undefined}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              data-contact-action={key === "website" ? undefined : "social_click"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium hover:bg-muted"
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

type TopLinkInput = {
  website?: string | null;
  social?: Record<string, string | null | undefined> | null;
  /** The booking page and its button's words ("Book now" for stays, else "Book online"). */
  booking?: { href: string | null | undefined; label: string } | null;
  tickets?: string | null;
  order?: string | null;
  appStore?: string | null;
  playStore?: string | null;
};

type TopLink = {
  key: string;
  label: string;
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Counted as its own kind of tap; the website by its address. */
  action?: "booking_click" | "ticket_click" | "order_click" | "app_click" | "social_click";
};

/** The website's address as people type it: "mzansibites.co.za". */
function siteName(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return "Website";
  }
}

const safe = (href: string | null | undefined) => {
  const value = href ? safeExternalHref(href) : undefined;
  return value && value !== "#" && /^https?:\/\//i.test(value) ? value : null;
};

/** Every important link of a post, in the order the row shows them. */
function topLinkItems(input: TopLinkInput): TopLink[] {
  const items: TopLink[] = [];
  const website = safe(input.website);
  if (website) items.push({ key: "website", label: siteName(website), href: website, icon: Globe });
  const booking = safe(input.booking?.href);
  if (booking && input.booking)
    items.push({
      key: "booking",
      label: input.booking.label,
      href: booking,
      icon: CalendarCheck,
      action: "booking_click",
    });
  const tickets = safe(input.tickets);
  if (tickets)
    items.push({
      key: "tickets",
      label: "Buy tickets",
      href: tickets,
      icon: Ticket,
      action: "ticket_click",
    });
  const order = safe(input.order);
  if (order)
    items.push({
      key: "order",
      label: "Order online",
      href: order,
      icon: ShoppingBag,
      action: "order_click",
    });
  const appStore = safe(input.appStore);
  if (appStore)
    items.push({
      key: "app-store",
      label: "App Store",
      href: appStore,
      icon: Smartphone,
      action: "app_click",
    });
  const playStore = safe(input.playStore);
  if (playStore)
    items.push({
      key: "play-store",
      label: "Google Play",
      href: playStore,
      icon: Smartphone,
      action: "app_click",
    });
  for (const link of postLinkItems(null, input.social))
    items.push({ ...link, action: "social_click" });
  return items;
}

/**
 * One row of link buttons under the post's name, on the first screen of a
 * phone: the website (showing its address), booking, tickets, ordering, the
 * app and social pages. Each opens in a new tab and is counted.
 */
export function PostTopLinks({ className, ...input }: TopLinkInput & { className?: string }) {
  const items = topLinkItems(input);
  if (items.length === 0) return null;
  return (
    <nav aria-label="Links" className={className}>
      <ul className="flex flex-wrap gap-2">
        {items.map(({ key, label, icon: Icon, href, action }) => (
          <li key={key} className={key === "website" ? "basis-full" : undefined}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              data-contact-action={action}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="max-w-[16rem] truncate">{label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function DirectionsLink({ url }: { url?: string | null }) {
  const href = mapPinHref(url);
  if (!href) return null;
  return (
    <a
      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary/10 px-4 text-sm font-semibold text-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      data-contact-action="directions_click"
    >
      <MapPin className="size-5" aria-hidden />
      Open location pin
    </a>
  );
}
