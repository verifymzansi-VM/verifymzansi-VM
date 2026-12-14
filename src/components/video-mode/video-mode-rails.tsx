"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Building2,
  CalendarCheck,
  Check,
  ChevronRight,
  Eye,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  Share2,
  ShoppingBag,
  Smartphone,
  SlidersHorizontal,
  Ticket,
  TreePalm,
} from "lucide-react";
import { WhatsAppBrandIcon } from "@/components/icons/social-brand-icons";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { useSharePost } from "@/components/immersive/use-share-post";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import { ContentLikeButton } from "@/components/listings/content-like-button";
import {
  ReachSheet,
  reachTarget,
  useReachOwner,
  type ReachChannel,
} from "@/components/contact/reach-owner";
import { feedContactConfig } from "@/components/listings/contact-action-configs";
import { ReportDialog } from "@/components/shared/report-dialog";
import { TrustPatch } from "@/components/trust/trust-patch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { TourismKind } from "@/lib/feed/browse";
import { AREA_ORDER, AREA_SHORT_LABELS } from "@/lib/feed/rollover";
import type { FeedMainAction, FeedSlide, FeedVertical } from "@/lib/feed/types";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useHydrated } from "@/hooks/use-hydrated";
import { primaryContact } from "@/lib/feed/primary-contact";
import { cn } from "@/lib/utils";
import { contactPhone } from "@/lib/utils/contact-links";
import { formatCompactCount } from "@/lib/utils/format";

/** Dark circle with a light ring: readable over any photo or video. 40px inside a 44px target. */
export const VM_CIRCLE =
  "flex h-10 w-10 items-center justify-center rounded-full bg-brand-green-950/75 text-white ring-1 ring-white/20 transition-colors";
/** The symbol inside a circle. */
export const VM_GLYPH = "h-[18px] w-[18px]";
/** The left column: the logo's size (32px), still inside a 44px touch target. */
const VM_SMALL_CIRCLE =
  "flex h-8 w-8 items-center justify-center rounded-full bg-brand-green-950/75 text-white ring-1 ring-white/20 transition-colors";
const VM_SMALL_GLYPH = "h-4 w-4";
const RAIL_TEXT = "vm-rail-text text-[11px] font-semibold leading-none text-white vm-shadow";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300";

/** Phone and tablet dialogs dock to the bottom edge, like a sheet. */
const VM_DIALOG_SHEET =
  "max-sm:bottom-0 max-sm:top-auto max-sm:max-h-[90dvh] max-sm:w-full max-sm:max-w-none max-sm:translate-y-0 max-sm:overflow-y-auto max-sm:rounded-b-none max-sm:rounded-t-3xl max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-sm:data-[state=closed]:slide-out-to-top-[100%] max-sm:data-[state=open]:slide-in-from-top-[100%]";

/* ─────────────────────────── Left: sections and filter ─────────────────────────── */

export const SECTION_ICONS: Record<FeedVertical, typeof ShoppingBag> = {
  market: ShoppingBag,
  business: Building2,
  tourism: TreePalm,
};

const TOURISM_LABELS: Record<TourismKind, string> = {
  all: "Tourism",
  stays: "Stays",
  events: "Events",
};

export function SectionRail({
  vertical,
  tourismKind,
  busy,
  onSelect,
  filter,
}: {
  vertical: FeedVertical;
  tourismKind: TourismKind;
  busy: FeedVertical | null;
  /** Choosing the section already shown opens its options (Tourism: all, stays, events). */
  onSelect: (vertical: FeedVertical) => void;
  /** The province and filters button, under the sections. */
  filter?: ReactNode;
}) {
  // Top to bottom in the roll-over order, so the highlight moves down as the visitor swipes on.
  return (
    <nav aria-label="Sections" data-vm-control className="flex flex-col items-center gap-1">
      {AREA_ORDER.map((value) => {
        const Icon = SECTION_ICONS[value];
        const label = AREA_SHORT_LABELS[value];
        const selected = value === vertical;
        const shown = value === "tourism" && selected ? TOURISM_LABELS[tourismKind] : label;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onSelect(value)}
            disabled={busy !== null}
            aria-pressed={selected}
            aria-label={
              value === "tourism"
                ? selected
                  ? `Tourism and events: showing ${TOURISM_LABELS[tourismKind].toLowerCase()}. Choose what to show`
                  : "Tourism and events"
                : label
            }
            className={cn(
              "flex min-h-11 w-11 flex-col items-center justify-center gap-1 rounded-2xl py-1.5",
              FOCUS
            )}
          >
            <span
              className={cn(
                VM_SMALL_CIRCLE,
                selected && "bg-white text-brand-green-950 ring-2 ring-brand-gold-300"
              )}
            >
              {busy === value ? (
                <Loader2 className={cn(VM_SMALL_GLYPH, "animate-spin")} aria-hidden="true" />
              ) : (
                <Icon className={VM_SMALL_GLYPH} aria-hidden="true" />
              )}
            </span>
            {selected ? (
              <span className={RAIL_TEXT} aria-hidden="true">
                {shown}
              </span>
            ) : null}
          </button>
        );
      })}
      {filter}
    </nav>
  );
}

/** The province and filters button: under Tourism, Business and Market, the same size. */
export function FilterButton({
  label,
  count,
  disabled,
  onClick,
}: {
  label: string;
  count: number;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn("relative mt-1 flex h-11 w-11 items-center justify-center rounded-2xl", FOCUS)}
    >
      <span className={VM_SMALL_CIRCLE}>
        <SlidersHorizontal className={VM_SMALL_GLYPH} aria-hidden="true" />
      </span>
      {count > 0 ? (
        <span
          className="absolute right-0 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-gold-300 px-1 text-[10px] font-bold text-brand-gold-950"
          aria-hidden="true"
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

/* ─────────────────────────── Buttons ─────────────────────────── */

/** A 40px circle with a 44px touch target; an optional word or count underneath. */
export function CircleButton({
  label,
  text,
  onClick,
  disabled,
  pressed,
  className,
  children,
}: {
  label: string;
  text?: string | null;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      className={cn("flex min-w-11 flex-col items-center gap-1 rounded-2xl p-0.5", FOCUS)}
    >
      <span className={cn(VM_CIRCLE, className)}>{children}</span>
      {text ? (
        <span className={RAIL_TEXT} aria-hidden="true">
          {text}
        </span>
      ) : null}
    </button>
  );
}

/* ─────────────────────────── Right: views, like, contact, share ─────────────────────────── */

type SideContact =
  | { kind: "whatsapp"; href: string; reveal: boolean }
  | { kind: "call"; href: string; phone: string | null; reveal: boolean }
  | { kind: "enquiry" };

/**
 * The ways to reach the poster under views and like: WhatsApp, Call and
 * Enquire, each one the poster offers, leaving out the one the action bar
 * already shows as its main button (so nothing shows twice).
 */
function sideContacts(slide: FeedSlide): SideContact[] {
  const main = slide.mainAction?.action;
  const list: SideContact[] = [];
  if (main !== "whatsapp") {
    const whatsapp = primaryContact(slide, "call");
    if (whatsapp?.kind === "whatsapp")
      list.push({ kind: "whatsapp", href: whatsapp.href, reveal: false });
    else if (whatsapp?.kind === "reveal" && whatsapp.via === "whatsapp")
      list.push({ kind: "whatsapp", href: whatsapp.href, reveal: true });
  }
  if (main !== "call") {
    const call = primaryContact(slide, "whatsapp");
    if (call?.kind === "call")
      list.push({ kind: "call", href: call.href, phone: call.phone, reveal: false });
    else if (call?.kind === "reveal" && call.via === "call")
      list.push({ kind: "call", href: call.href, phone: null, reveal: true });
  }
  if (main !== "enquiry" && slide.contact.showMessageButton) list.push({ kind: "enquiry" });
  return list;
}

const RAIL_ITEM = cn("flex min-w-11 flex-col items-center gap-1 rounded-2xl p-0.5", FOCUS);

/**
 * Views, like, then the ways to reach the poster that are not already the
 * action bar's main button (sideContacts), then share.
 */
export function ActionRail({
  slide,
  views,
  analytics,
}: {
  slide: FeedSlide;
  views: number;
  analytics: boolean;
}) {
  const { share, copied, shareCount, sharing, shareError } = useSharePost(slide, analytics);
  const contacts = sideContacts(slide);
  const config = feedContactConfig(slide);
  // A private seller's WhatsApp or Call opens the chat or the dialer on the tap.
  const reach = useReachOwner(reachTarget(config), {
    armed: contacts.some((item) => item.kind !== "enquiry" && item.reveal),
    shareTitle: config.shareTitle,
    sharePath: config.sharePath,
  });
  return (
    <div
      role="group"
      aria-label="Post actions"
      data-vm-control
      className="vm-actions relative flex flex-col items-center gap-2.5"
    >
      {/* First, in the same circle as Like; not a button: views only count. */}
      <div className="flex min-w-11 flex-col items-center gap-1 p-0.5">
        <span className={VM_CIRCLE} aria-hidden="true">
          <Eye className={VM_GLYPH} />
        </span>
        <span className={RAIL_TEXT} aria-hidden="true">
          {formatCompactCount(views)}
        </span>
        <span className="sr-only">{views === 1 ? "1 view" : `${views} views`}</span>
      </div>

      <ContentLikeButton
        key={slide.key}
        variant="rail"
        className="vm-like"
        targetId={slide.id}
        targetType={slide.targetType}
        initialLikeCount={slide.engagement.likes}
        initialLiked={slide.engagement.viewerHasLiked}
      />

      {contacts.map((item) => {
        if (item.kind === "enquiry")
          return (
            <ContentEnquiryAction
              key="enquiry"
              config={feedContactConfig(slide)}
              contentClassName={VM_DIALOG_SHEET}
              renderTrigger={(open) => (
                <button
                  type="button"
                  onClick={open}
                  aria-label="Send a private enquiry"
                  className={RAIL_ITEM}
                >
                  <span className={VM_CIRCLE}>
                    <MessageSquare className={VM_GLYPH} aria-hidden="true" />
                  </span>
                  <span className={RAIL_TEXT} aria-hidden="true">
                    Enquire
                  </span>
                </button>
              )}
            />
          );
        const whatsapp = item.kind === "whatsapp";
        const label = whatsapp ? "WhatsApp" : "Call";
        const channel: ReachChannel = item.kind;
        const href = item.reveal ? reach.href(channel) : item.href;
        const inner = (
          <>
            <span className={VM_CIRCLE}>
              {reach.busy === channel ? (
                <Loader2 className={cn(VM_GLYPH, "animate-spin")} aria-hidden="true" />
              ) : whatsapp ? (
                <WhatsAppIcon className="h-[22px] w-[22px] text-[#25D366]" />
              ) : (
                <Phone className={VM_GLYPH} aria-hidden="true" />
              )}
            </span>
            <span className={RAIL_TEXT} aria-hidden="true">
              {label}
            </span>
          </>
        );
        const ariaLabel =
          item.kind === "call" && item.phone
            ? `Call ${slide.owner.name} on ${item.phone}`
            : `${label} ${slide.owner.name}`;
        // A private seller's number: fetched on the tap, then the app opens.
        return !href ? (
          <button
            key={item.kind}
            type="button"
            onClick={() => reach.reach(channel)}
            aria-label={ariaLabel}
            aria-busy={reach.busy === channel}
            data-contact-action={whatsapp ? "whatsapp_click" : "phone_click"}
            className={RAIL_ITEM}
          >
            {inner}
          </button>
        ) : (
          <a
            key={item.kind}
            href={href}
            aria-label={ariaLabel}
            className={RAIL_ITEM}
            {...(whatsapp ? { target: "_blank", rel: "noopener noreferrer nofollow ugc" } : {})}
          >
            {inner}
          </a>
        );
      })}

      {contacts.some((item) => item.kind !== "enquiry" && item.reveal) ? (
        <ReachSheet
          owner={reach}
          name={slide.owner.name}
          revealable={slide.contact.revealable ?? null}
          contentClassName={VM_DIALOG_SHEET}
        />
      ) : null}

      <CircleButton
        label={
          copied
            ? "Link copied"
            : shareCount
              ? `Share this post. ${shareCount} recorded shares`
              : "Share this post"
        }
        text={shareCount ? formatCompactCount(shareCount) : "Share"}
        onClick={() => void share()}
        disabled={sharing}
      >
        {copied ? (
          <Check className={cn(VM_GLYPH, "text-emerald-300")} aria-hidden="true" />
        ) : (
          <Share2 className={VM_GLYPH} aria-hidden="true" />
        )}
      </CircleButton>

      <span
        className={
          shareError
            ? "absolute bottom-0 right-full mr-2 w-56 rounded-xl bg-brand-green-950 px-3 py-2 text-xs text-white shadow-lg"
            : "sr-only"
        }
        aria-live="polite"
      >
        {shareError ?? (copied ? "Link copied" : "")}
      </span>
    </div>
  );
}

/* ─────────────────────────── More sheet ─────────────────────────── */

const ROW =
  "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function MoreSheet({
  slide,
  open,
  onOpenChange,
}: {
  slide: FeedSlide;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // WhatsApp, Call and Enquire are in the right column or the action bar, so
  // the sheet keeps the rest: directions, website and reporting.
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-3xl px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-5"
      >
        <SheetHeader className="px-2 pb-2 text-left">
          <SheetTitle className="line-clamp-1 pr-10">{slide.title}</SheetTitle>
          <SheetDescription>Directions, website and reporting.</SheetDescription>
        </SheetHeader>
        <div className="space-y-1">
          {slide.mapUrl ? (
            <a
              href={slide.mapUrl}
              data-contact-action="directions_click"
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              className={ROW}
            >
              <MapPin className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Directions
            </a>
          ) : null}
          {slide.website ? (
            <a
              href={slide.website}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              className={ROW}
            >
              <Globe className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Website
            </a>
          ) : null}
          <ReportDialog
            targetId={slide.id}
            targetType={slide.targetType}
            targetName={slide.title}
            triggerLabel="Report this post"
            className={cn(ROW, "h-auto justify-start [&_svg]:h-5 [&_svg]:w-5")}
            contentClassName={VM_DIALOG_SHEET}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ─────────────────────────── Bottom: the post ─────────────────────────── */

/** The title and, where the post has one, its price. Everything else is on the Details page. */
/** The post's first description, for the two lines under the title. */
function slideDescription(slide: FeedSlide): string | null {
  const text = [...slide.left, ...slide.right].find((section) => section.type === "text");
  const body = text?.type === "text" ? text.body.replace(/\s+/g, " ").trim() : "";
  return body || null;
}

/**
 * Title and price (every poster is verified, so no name or badges here), and
 * when there is room under the picture, two lines of the description.
 */
export function PostSummary({
  slide,
  headingLevel,
  withDescription = false,
}: {
  slide: FeedSlide;
  headingLevel: "h1" | "h2";
  withDescription?: boolean;
}) {
  const Heading = headingLevel;
  const figure = slide.headline.figure;
  const description = withDescription ? slideDescription(slide) : null;
  return (
    <div className="vm-shadow space-y-1 text-white">
      <Heading className="line-clamp-2 font-display text-lg font-bold leading-snug">
        {slide.title}
      </Heading>
      {slide.kind === "listing" && slide.viewedItemAt && (
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <TrustPatch kind="seen" size="sm" interactive={false} />
          Item viewed by VerifyMzansi
        </p>
      )}
      {figure ? (
        <p className="text-sm font-bold text-brand-gold-300">
          {figure.value}
          {figure.note ? (
            <span className="ml-1 text-xs font-medium text-white/80">{figure.note}</span>
          ) : null}
        </p>
      ) : null}
      {description ? <p className="line-clamp-2 text-sm text-white/80">{description}</p> : null}
    </div>
  );
}

const MAIN_ICONS = {
  booking: CalendarCheck,
  tickets: Ticket,
  order: ShoppingBag,
  website: Globe,
  app: Smartphone,
  call: Phone,
  enquiry: MessageSquare,
} as const;

const TRACKED: Partial<Record<FeedMainAction["action"], string>> = {
  booking: "booking_click",
  tickets: "ticket_click",
  order: "order_click",
  app: "app_click",
};

/** "Get the app": the store for this phone, else whichever the post has. */
function appStoreFor(stores: FeedMainAction["stores"]): string | null {
  if (!stores) return null;
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/iPhone|iPad|iPod|Macintosh/i.test(agent) && stores.appStore) return stores.appStore;
  if (/Android/i.test(agent) && stores.playStore) return stores.playStore;
  return stores.appStore ?? stores.playStore;
}

/**
 * The bottom bar: the poster's main button, full width, then Details as a
 * quiet outline. Like a video advert's button, the main button starts
 * see-through and fills gold after about 2 seconds.
 */
export function ActionBar({ slide, onDetails }: { slide: FeedSlide; onDetails: () => void }) {
  const reducedMotion = useReducedMotion();
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setFilled(true), 2000);
    return () => window.clearTimeout(timer);
  }, []);
  const hydrated = useHydrated();
  const main = slide.mainAction;
  const config = feedContactConfig(slide);
  const reachMain = main?.action === "whatsapp" || main?.action === "call" ? main.action : null;
  const reach = useReachOwner(reachTarget(config), {
    armed:
      reachMain !== null &&
      Boolean(slide.contact.revealable?.[reachMain === "call" ? "phone" : "whatsapp"]),
    shareTitle: config.shareTitle,
    sharePath: config.sharePath,
  });
  // After hydration: the store depends on the visitor's phone.
  const appHref = hydrated && main?.action === "app" ? appStoreFor(main.stores) : null;

  const mainClass = cn(
    "inline-flex h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-4 text-sm font-bold",
    filled || reducedMotion
      ? "bg-brand-gold-300 text-brand-gold-950"
      : "bg-white/20 text-white ring-1 ring-white/30",
    reducedMotion ? null : "transition-colors duration-500",
    FOCUS
  );
  const inner = (label: string, icon: ReactNode) => (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </>
  );

  let button: ReactNode = null;
  if (main) {
    const Icon = main.action === "whatsapp" ? null : MAIN_ICONS[main.action];
    const icon = Icon ? (
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
    ) : (
      <WhatsAppBrandIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
    );
    const contact = primaryContact(slide);
    if (main.action === "enquiry") {
      button = (
        <ContentEnquiryAction
          config={feedContactConfig(slide)}
          contentClassName={VM_DIALOG_SHEET}
          renderTrigger={(open) => (
            <button type="button" onClick={open} className={mainClass}>
              {inner(main.label, icon)}
            </button>
          )}
        />
      );
    } else if (main.action === "whatsapp" || main.action === "call") {
      // A business's own number, else the details page reveals the seller's.
      const phone =
        main.action === "call" && slide.contact.showPhoneButton
          ? contactPhone(slide.contact.phone)
          : null;
      const channel: ReachChannel = main.action;
      const href =
        main.action === "whatsapp" && contact?.kind === "whatsapp"
          ? contact.href
          : phone
            ? `tel:${phone}`
            : reach.href(channel);
      button = !href ? (
        // A private seller's number: fetched on the tap, then the app opens.
        <>
          <button
            type="button"
            onClick={() => reach.reach(channel)}
            aria-busy={reach.busy === channel}
            data-contact-action={channel === "whatsapp" ? "whatsapp_click" : "phone_click"}
            className={mainClass}
          >
            {inner(
              main.label,
              reach.busy === channel ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                icon
              )
            )}
          </button>
          <ReachSheet
            owner={reach}
            name={slide.owner.name}
            revealable={slide.contact.revealable ?? null}
            contentClassName={VM_DIALOG_SHEET}
          />
        </>
      ) : (
        <a
          href={href}
          className={mainClass}
          {...(href.startsWith("https:")
            ? { target: "_blank", rel: "noopener noreferrer nofollow ugc" }
            : {})}
        >
          {inner(main.label, icon)}
        </a>
      );
    } else {
      const href = main.action === "app" ? appHref : main.href;
      button = href ? (
        <a
          href={href}
          data-contact-action={TRACKED[main.action]}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className={mainClass}
        >
          {inner(main.label, icon)}
        </a>
      ) : null;
    }
  } else if (slide.contact.cta) {
    const cta = slide.contact.cta;
    const Icon = cta.icon === "tickets" ? Ticket : CalendarCheck;
    button = (
      <a
        href={cta.href}
        data-contact-action={cta.icon === "tickets" ? "ticket_click" : "booking_click"}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className={mainClass}
      >
        {inner(cta.label, <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />)}
      </a>
    );
  }

  return (
    <div className="flex items-center gap-2" data-vm-control>
      {button}
      <Link
        href={slide.href}
        prefetch={false}
        onClick={onDetails}
        className={cn(
          "inline-flex h-11 shrink-0 items-center gap-1 rounded-xl px-3 text-sm font-semibold",
          button
            ? "text-white ring-1 ring-white/50"
            : "rounded-full bg-white pl-4 text-brand-green-950",
          FOCUS
        )}
      >
        Details
        {button ? null : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        <span className="sr-only">for {slide.title}</span>
      </Link>
    </div>
  );
}
