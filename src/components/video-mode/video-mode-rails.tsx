"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Building2,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronRight,
  Eye,
  Flag,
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
import type { FeedArea } from "@/lib/feed/browse";
import { AREA_ORDER, AREA_SHORT_LABELS } from "@/lib/feed/rollover";
import type { FeedMainAction, FeedSlide } from "@/lib/feed/types";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useHydrated } from "@/hooks/use-hydrated";
import { primaryContact } from "@/lib/feed/primary-contact";
import { cn } from "@/lib/utils";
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

export const SECTION_ICONS: Record<FeedArea, typeof ShoppingBag> = {
  market: ShoppingBag,
  business: Building2,
  tourism: TreePalm,
  events: CalendarDays,
};

export function SectionRail({
  area,
  busy,
  onSelect,
  filter,
}: {
  area: FeedArea;
  busy: FeedArea | null;
  onSelect: (area: FeedArea) => void;
  /** The province and filters button, under the sections. */
  filter?: ReactNode;
}) {
  // Top to bottom in the roll-over order, so the highlight moves down as the visitor swipes on.
  return (
    <nav aria-label="Sections" data-vm-control className="flex flex-col items-center gap-1">
      {AREA_ORDER.map((value) => {
        const Icon = SECTION_ICONS[value];
        const label = AREA_SHORT_LABELS[value];
        const selected = value === area;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onSelect(value)}
            disabled={busy !== null}
            aria-pressed={selected}
            aria-label={label}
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
                {label}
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

type BarContact = "whatsapp" | "call";
type ContactRoute = { href: string; phone: string | null; reveal: boolean };

/** Where WhatsApp and Call go for this post, when the poster offers them. */
function contactRoutes(slide: FeedSlide): Partial<Record<BarContact, ContactRoute>> {
  const routes: Partial<Record<BarContact, ContactRoute>> = {};
  const whatsapp = primaryContact(slide, "call");
  if (whatsapp?.kind === "whatsapp")
    routes.whatsapp = { href: whatsapp.href, phone: null, reveal: false };
  else if (whatsapp?.kind === "reveal" && whatsapp.via === "whatsapp")
    routes.whatsapp = { href: whatsapp.href, phone: null, reveal: true };
  const call = primaryContact(slide, "whatsapp");
  if (call?.kind === "call") routes.call = { href: call.href, phone: call.phone, reveal: false };
  else if (call?.kind === "reveal" && call.via === "call")
    routes.call = { href: call.href, phone: null, reveal: true };
  return routes;
}

interface BarPlan {
  /** The big button: the poster's own main button, a booking link, a contact, or Enquire. */
  main: "poster" | "cta" | BarContact | "enquiry" | null;
  /** The small contact button beside it, when there is a second way to reach the poster. */
  secondary: BarContact | null;
}

/**
 * The bottom bar holds three buttons: one big main button, then a small
 * second contact and a small Details. Enquire stays in the side column, so a
 * poster whose main button is Enquire gets WhatsApp or Call as the big button
 * when they offer one.
 */
/**
 * Whether the poster's own main button can do anything: a link button needs
 * its address, Get the app a store, and WhatsApp or Call a number. When it
 * cannot, the bar falls back to a contact instead of a dead button.
 */
function posterButtonWorks(
  slide: FeedSlide,
  routes: Partial<Record<BarContact, ContactRoute>>
): boolean {
  const main = slide.mainAction;
  if (!main) return false;
  if (main.action === "whatsapp" || main.action === "call") return Boolean(routes[main.action]);
  if (main.action === "app") return Boolean(main.stores?.appStore || main.stores?.playStore);
  if (main.action === "enquiry") return true;
  return Boolean(main.href);
}

function barPlan(slide: FeedSlide): BarPlan {
  const routes = contactRoutes(slide);
  const posterMain = slide.mainAction?.action ?? null;
  const firstContact = (["whatsapp", "call"] as const).find((kind) => routes[kind]) ?? null;
  let main: BarPlan["main"];
  if (posterMain === "enquiry" && slide.otherActions) main = "enquiry";
  else if (posterMain && posterMain !== "enquiry" && posterButtonWorks(slide, routes))
    main = "poster";
  else if (!posterMain && slide.contact.cta) main = "cta";
  else if (firstContact) main = firstContact;
  else main = posterMain === "enquiry" ? "enquiry" : null;
  const used =
    main === "whatsapp" || main === "call"
      ? main
      : main === "poster" && (posterMain === "whatsapp" || posterMain === "call")
        ? posterMain
        : null;
  const secondary = (["whatsapp", "call"] as const).find((kind) => routes[kind] && kind !== used);
  return { main, secondary: secondary ?? null };
}

/**
 * The ways to reach the poster under views and like: WhatsApp, Call and
 * Enquire, each one the poster offers, leaving out those the action bar
 * already shows (so nothing shows twice).
 */
function sideContacts(slide: FeedSlide): SideContact[] {
  const plan = barPlan(slide);
  const routes = contactRoutes(slide);
  const inBar = new Set<string>(slide.otherActions?.map((a) => a.action));
  if (!slide.otherActions && plan.secondary) inBar.add(plan.secondary);
  if (plan.main === "whatsapp" || plan.main === "call" || plan.main === "enquiry")
    inBar.add(plan.main);
  const posterMain = slide.mainAction?.action;
  if (plan.main === "poster" && (posterMain === "whatsapp" || posterMain === "call"))
    inBar.add(posterMain);
  const list: SideContact[] = [];
  if (routes.whatsapp && !inBar.has("whatsapp"))
    list.push({ kind: "whatsapp", href: routes.whatsapp.href, reveal: routes.whatsapp.reveal });
  if (routes.call && !inBar.has("call"))
    list.push({
      kind: "call",
      href: routes.call.href,
      phone: routes.call.phone,
      reveal: routes.call.reveal,
    });
  if (!inBar.has("enquiry") && (slide.contact.showMessageButton || posterMain === "enquiry"))
    list.push({ kind: "enquiry" });
  return list;
}

const RAIL_ITEM = cn("flex min-w-11 flex-col items-center gap-1 rounded-2xl p-0.5", FOCUS);

/**
 * Views, like, then the ways to reach the poster that are not already the
 * action bar's main button (sideContacts), then share and report. A column too
 * tall for the screen scrolls, with Report always in sight under it.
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
      className="vm-actions pointer-events-auto relative flex max-h-full flex-col items-center gap-2.5"
    >
      <div className="vm-actions-list flex min-h-0 flex-col items-center gap-2.5 overflow-y-auto overscroll-contain p-0.5 [scrollbar-width:none] [&>*]:shrink-0">
        {/* First, in the same circle as Like; not a button: views only count. */}
        <div className="vm-views flex min-w-11 flex-col items-center gap-1 p-0.5">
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

        {slide.mapUrl && (
          <a
            className={RAIL_ITEM}
            href={slide.mapUrl}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            data-contact-action="directions_click"
            aria-label="Open map"
          >
            <MapPin className={VM_GLYPH} />
            <span className="text-xs">Map</span>
          </a>
        )}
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
      </div>
      <ReportDialog
        targetId={slide.id}
        targetType={slide.targetType}
        targetName={slide.title}
        contentClassName={VM_DIALOG_SHEET}
        trigger={
          <button type="button" aria-label="Report this post" className={cn(RAIL_ITEM, "shrink-0")}>
            <span className={VM_CIRCLE}>
              <Flag className={VM_GLYPH} aria-hidden="true" />
            </span>
            <span className={RAIL_TEXT} aria-hidden="true">
              Report
            </span>
          </button>
        }
      />

      <span
        className={
          shareError
            ? // At the top of the screen: beside the column it would sit under the post's title.
              "fixed left-1/2 top-[calc(env(safe-area-inset-top)+68px)] w-56 -translate-x-1/2 rounded-xl bg-brand-green-950 px-3 py-2 text-center text-xs text-white shadow-lg"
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

/** Whether the sheet has anything to show; without it there is no More button. */
export function hasMoreOptions(slide: FeedSlide): boolean {
  return Boolean(slide.mapUrl || slide.website);
}

export function MoreSheet({
  slide,
  open,
  onOpenChange,
}: {
  slide: FeedSlide;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // WhatsApp, Call, Enquire and Report are in the right column or the action
  // bar, so the sheet keeps the rest: directions and website.
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-3xl px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-5"
      >
        <SheetHeader className="px-2 pb-2 text-left">
          <SheetTitle className="line-clamp-1 pr-10">{slide.title}</SheetTitle>
          <SheetDescription>Directions and website.</SheetDescription>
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
  follow: Globe,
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
 * The bottom bar: one big main button, then two small ones, a second way to
 * reach the poster and Details. Like a video advert's button, the main button
 * starts see-through and takes on a soft green after about 2 seconds.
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
  const plan = barPlan(slide);
  const routes = contactRoutes(slide);
  const config = feedContactConfig(slide);
  // The contacts in the bar: the main one (the poster's own or the stand-in), then the small one.
  const mainContact: BarContact | null =
    plan.main === "whatsapp" || plan.main === "call"
      ? plan.main
      : plan.main === "poster" && (main?.action === "whatsapp" || main?.action === "call")
        ? main.action
        : null;
  const extraNumbers = slide.otherActions?.flatMap(({ action }) =>
    action === "call" || action === "whatsapp" ? [action] : []
  ) as BarContact[] | undefined;
  const barContacts = [mainContact, ...(extraNumbers ?? [plan.secondary])].filter(
    (kind): kind is BarContact => kind !== null
  );
  const reach = useReachOwner(reachTarget(config), {
    armed: barContacts.some((kind) =>
      Boolean(slide.contact.revealable?.[kind === "call" ? "phone" : "whatsapp"])
    ),
    shareTitle: config.shareTitle,
    sharePath: config.sharePath,
  });
  // After hydration: the store depends on the visitor's phone.
  const appHref = hydrated && main?.action === "app" ? appStoreFor(main.stores) : null;

  const mainClass = cn(
    "inline-flex h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-4 text-sm font-bold text-white backdrop-blur-md",
    filled || reducedMotion
      ? "bg-brand-green-500/35 ring-1 ring-brand-green-300/30"
      : "bg-white/15 ring-1 ring-white/30",
    reducedMotion ? null : "transition-colors duration-500",
    FOCUS
  );
  const smallClass = cn(
    "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-black/20 px-3 text-sm font-semibold text-white ring-1 ring-white/50 backdrop-blur-md",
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
  const contactIcon = (kind: BarContact) =>
    reach.busy === kind ? (
      <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
    ) : kind === "whatsapp" ? (
      <WhatsAppBrandIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
    ) : (
      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
    );

  /** WhatsApp or Call: a link once the number is known, else fetched on the tap. */
  const contactButton = (
    kind: BarContact,
    className: string,
    content: ReactNode,
    name?: string
  ) => {
    const route = routes[kind];
    const href = route && !route.reveal ? route.href : reach.href(kind);
    const action = kind === "whatsapp" ? "whatsapp_click" : "phone_click";
    return !href ? (
      <button
        key={kind}
        type="button"
        onClick={() => reach.reach(kind)}
        aria-busy={reach.busy === kind}
        aria-label={name}
        data-contact-action={action}
        className={className}
      >
        {content}
      </button>
    ) : (
      <a
        key={kind}
        href={href}
        aria-label={name}
        className={className}
        {...(href.startsWith("https:")
          ? { target: "_blank", rel: "noopener noreferrer nofollow ugc" }
          : {})}
      >
        {content}
      </a>
    );
  };

  let button: ReactNode = null;
  if (plan.main === "poster" && main) {
    if (main.action === "whatsapp" || main.action === "call") {
      button = contactButton(main.action, mainClass, inner(main.label, contactIcon(main.action)));
    } else if (main.action !== "enquiry") {
      const Icon = MAIN_ICONS[main.action];
      const href = main.action === "app" ? appHref : main.href;
      button = href ? (
        <a
          href={href}
          data-contact-action={TRACKED[main.action]}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className={mainClass}
        >
          {inner(main.label, <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />)}
        </a>
      ) : null;
    }
  } else if (plan.main === "cta" && slide.contact.cta) {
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
  } else if (plan.main === "whatsapp" || plan.main === "call") {
    button = contactButton(
      plan.main,
      mainClass,
      inner(plan.main === "whatsapp" ? "WhatsApp" : "Call", contactIcon(plan.main))
    );
  } else if (plan.main === "enquiry") {
    button = (
      <ContentEnquiryAction
        config={feedContactConfig(slide)}
        contentClassName={VM_DIALOG_SHEET}
        renderTrigger={(open) => (
          <button type="button" onClick={open} className={mainClass}>
            {inner(
              main?.label ?? "Enquire",
              <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
          </button>
        )}
      />
    );
  }

  const secondaryLabel = plan.secondary === "whatsapp" ? "WhatsApp" : "Call";
  const secondary = plan.secondary
    ? contactButton(
        plan.secondary,
        smallClass,
        <>
          {contactIcon(plan.secondary)}
          {/* The word steps aside on narrow phones, so the main button keeps its room. */}
          <span className="max-[409px]:hidden">{secondaryLabel}</span>
        </>,
        plan.secondary === "call" && routes.call?.phone
          ? `Call ${slide.owner.name} on ${routes.call.phone}`
          : `${secondaryLabel} ${slide.owner.name}`
      )
    : null;

  return (
    <div className="flex items-center gap-1.5" data-vm-control>
      {button}
      {slide.otherActions
        ? slide.otherActions.map(({ action, label, href, stores }) => {
            if (action === "whatsapp" || action === "call")
              return contactButton(action, smallClass, contactIcon(action), label);
            const Icon = MAIN_ICONS[action];
            if (action === "enquiry")
              return (
                <ContentEnquiryAction
                  key={action}
                  config={config}
                  contentClassName={VM_DIALOG_SHEET}
                  renderTrigger={(open) => (
                    <button type="button" className={smallClass} aria-label={label} onClick={open}>
                      <Icon className="size-5" />
                    </button>
                  )}
                />
              );
            const url = action === "app" ? appStoreFor(stores) : href;
            return url ? (
              <a
                key={action}
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                data-contact-action={TRACKED[action]}
                aria-label={label}
                title={label}
                className={smallClass}
              >
                <Icon className="size-5" />
              </a>
            ) : null;
          })
        : secondary}
      <Link
        href={slide.href}
        prefetch={false}
        onClick={onDetails}
        className={cn(
          button || secondary ? smallClass : "rounded-full bg-white pl-4 text-brand-green-950",
          !(button || secondary) &&
            "inline-flex h-11 shrink-0 items-center gap-1 px-3 text-sm font-semibold",
          FOCUS
        )}
      >
        Details
        {button || secondary ? null : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        <span className="sr-only">for {slide.title}</span>
      </Link>
      {barContacts.some((kind) => routes[kind]?.reveal) ? (
        <ReachSheet
          owner={reach}
          name={slide.owner.name}
          revealable={slide.contact.revealable ?? null}
          contentClassName={VM_DIALOG_SHEET}
        />
      ) : null}
    </div>
  );
}
