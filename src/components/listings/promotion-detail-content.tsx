"use client";

import { VideoViewTracker } from "@/components/ui/video-view-tracker";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";
import Image from "next/image";
import {
  Building2,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Globe,
  MapPin,
  Maximize2,
  Music2,
  Play,
  Ticket,
  Timer,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { PromotionContactActions } from "@/components/listings/promotion-contact-actions";
import { BusinessStickers } from "@/components/trust/business-stickers";
import { ID_REVIEWED_TRUST_LEVEL } from "@/lib/business-verification/public";
import { VerifiedPosition } from "@/components/trust/verified-position";
import { MediaLightbox } from "@/components/ui/media-lightbox-lazy";
import { MainActionBar } from "@/components/listings/main-action-bar";
import { promotionContactConfig } from "@/components/listings/contact-action-configs";
import { shownMainAction } from "@/lib/business/main-action";
import { formatRandAmount, formatSaLongDate, formatZARShort } from "@/lib/utils/format";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/utils/sanitize-html";
import { DirectionsLink, PostTopLinks } from "@/components/listings/post-links";
import {
  EVENT_ID_CHECK_LINE,
  eventChecksId,
  eventEntryFacts,
} from "@/lib/forms/event-entry-details";
import { type BusinessCategory, type AccountVerificationStatus } from "@/types/enums";
import { getPromotionCategoryDisplayLabel } from "@/lib/utils/promotion-category";
import { EVENT_AGE_RESTRICTIONS, EVENT_TYPES, eventPrompts } from "@/lib/constants/categories";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { readAccountVerificationStatus } from "@/lib/account/compat";
import { ProfileVideoPlayer } from "@/components/ui/profile-video-player";
import { leaveFullscreen } from "@/lib/utils/fullscreen";
import type { EventDetails, TicketTier } from "@/types/tourism-details";
import { useHorizontalSwipeNavigation } from "@/hooks/use-horizontal-swipe-navigation";
import { useTrackContentView } from "@/hooks/use-track-content-view";
import { useHydrated } from "@/hooks/use-hydrated";
import { describeListingPrice, humanizeKey } from "@/lib/presentation/listing-facts";
import {
  POST_MEDIA_FIRST_SCREEN_HEIGHT,
  PostMediaCaption,
  useMediaPlaying,
} from "@/components/listings/poster-caption";
import {
  buildEventCalendarUrl,
  EVENT_RAIN_POLICY_LABELS,
  formatLooseDate,
  getEventState,
  type EventState,
  formatEventWhen,
} from "@/lib/presentation/event-facts";
import { placeLine } from "@/lib/utils/place-line";
import { SideMediaArrows } from "@/components/shared/side-media-arrows";

export interface PromotionDetailRecord {
  id: string;
  owner_id: string;
  business_id: string | null;
  title: string;
  description: string;
  promotion_type: string;
  category: string | null;
  category_key: BusinessCategory | null;
  photos: string[] | null;
  videos: string[] | null;
  video_thumbnail: string | null;
  price_cents: number | null;
  price_negotiable: boolean;
  location_province: string;
  location_city: string;
  location_town: string | null;
  location_address: string | null;
  contact_methods: string[] | null;
  start_date: string | null;
  end_date: string | null;
  boost_until: string | null;
  featured_until: string | null;
  view_count: number | null;
  like_count?: number | null;
  created_at: string;
  logo_url?: string | null;
  event_details?: EventDetails | null;
  media_width?: number | null;
  media_height?: number | null;
}

export interface PromotionAdvertiserRecord {
  display_name: string | null;
  account_verification_status?: AccountVerificationStatus | null;
  phone: string | null;
  masked_phone_public: string | null;
  /** A number exists that any visitor can reveal. */
  has_phone?: boolean;
}

export interface LinkedBusinessRecord {
  id: string;
  owner_id?: string | null;
  business_name: string;
  logo_url: string | null;
  cipc_verified_at?: string | null;
  seen_verified_at?: string | null;
  seen_method?: string | null;
  seen_city?: string | null;
  owner_verified_role?: string | null;
  owner_position_title?: string | null;
}

type PromotionMediaItem = {
  kind: "video" | "photo";
  url: string;
  poster?: string;
  photoNumber?: number;
};

const EVENT_STATE_BADGE: Record<EventState, { label: string; className: string }> = {
  upcoming: {
    label: "Upcoming Event",
    className: "bg-brand-blue text-white",
  },
  ongoing: {
    label: "Happening Now",
    className: "bg-brand-green text-white",
  },
  ended: {
    label: "Event Ended",
    className: "bg-muted text-foreground",
  },
};

const CONTACT_METHOD_LABELS: Record<string, string> = {
  call: "Phone Call",
  whatsapp: "WhatsApp",
  form: "Contact Form",
};

/* ─── Countdown (isolated so the 1s tick doesn't re-render the whole page) ─── */
function EventCountdown({
  targetDate,
  label,
  calendarUrl,
}: {
  targetDate: string | null;
  label: string;
  calendarUrl: string | null;
}) {
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
  } | null>(null);

  useEffect(() => {
    if (!targetDate) return;

    function compute() {
      const diff = new Date(targetDate!).getTime() - Date.now();
      if (diff <= 0) {
        setTimeLeft(null);
        return;
      }
      setTimeLeft({
        days: Math.floor(diff / 86_400_000),
        hours: Math.floor((diff % 86_400_000) / 3_600_000),
        minutes: Math.floor((diff % 3_600_000) / 60_000),
        seconds: Math.floor((diff % 60_000) / 1000),
      });
    }

    compute();
    const interval = setInterval(compute, 1000);
    return () => clearInterval(interval);
  }, [targetDate]);

  if (!timeLeft) return null;

  return (
    <div
      role="timer"
      className="grid gap-3 rounded-3xl bg-gradient-to-br from-[#063b31] to-[#052520] p-4 text-white shadow-sm"
    >
      <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-amber-300">
        <Timer className="h-4 w-4" />
        <span className="inline">{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        {[
          { value: timeLeft.days, label: "Days" },
          { value: timeLeft.hours, label: "Hours" },
          { value: timeLeft.minutes, label: "Min" },
          { value: timeLeft.seconds, label: "Sec" },
        ].map((unit) => (
          <div key={unit.label} className="rounded-xl bg-white/10 py-2 ring-1 ring-white/15">
            <div className="text-2xl font-semibold tabular-nums sm:text-3xl">
              {String(unit.value).padStart(2, "0")}
            </div>
            <div className="text-xs text-white/80">{unit.label}</div>
          </div>
        ))}
      </div>
      {calendarUrl && (
        <Button
          asChild
          variant="outline"
          size="sm"
          className="min-h-11 w-full justify-center gap-1 text-sm text-foreground"
        >
          <a
            href={calendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Add to Calendar"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            <span>Add to calendar</span>
          </a>
        </Button>
      )}
    </div>
  );
}

export function PromotionDetailContent({
  promotion,
  advertiserProfile,
  linkedBusiness,
  showContactActions = true,
  showContactSummary = false,
  trackView = true,
  layoutMode = "public",
}: {
  promotion: PromotionDetailRecord;
  advertiserProfile: PromotionAdvertiserRecord | null;
  linkedBusiness: LinkedBusinessRecord | null;
  showContactActions?: boolean;
  showContactSummary?: boolean;
  trackView?: boolean;
  layoutMode?: "public" | "review";
}) {
  const isReviewLayout = layoutMode === "review";
  // Create/edit previews already have a page h1.
  const TitleTag = isReviewLayout ? "h2" : "h1";
  const shouldTrackView = trackView && !isReviewLayout;
  const [viewCount, setViewCount] = useState(promotion.view_count ?? 0);
  const handleViewRecorded = useCallback(() => {
    setViewCount((currentCount) => currentCount + 1);
  }, []);
  useTrackContentView(promotion.id, "promotion", shouldTrackView, handleViewRecorded);
  // The event state depends on "now": resolve it after mount so server and
  // browser render the same markup (no hydration mismatch at start/end times).
  const isHydrated = useHydrated();
  // eslint-disable-next-line react-hooks/purity -- read the clock only after hydration
  const nowMs = isHydrated ? Date.now() : null;
  const photos = promotion.photos ?? [];
  const videos = promotion.videos ?? [];
  const leadVideo = videos[0] ?? null;
  const leadPhoto = photos[0] ?? null;
  const leadPoster = promotion.video_thumbnail || leadPhoto || undefined;
  const mediaItems: PromotionMediaItem[] = leadVideo
    ? [
        { kind: "video", url: leadVideo, poster: leadPoster },
        ...videos.slice(1).map((url) => ({
          kind: "video" as const,
          url,
          poster: leadPoster,
        })),
        ...photos.map((url, index) => ({
          kind: "photo" as const,
          url,
          photoNumber: index + 1,
        })),
      ]
    : leadPhoto
      ? [
          { kind: "photo", url: leadPhoto, photoNumber: 1 },
          ...videos.map((url) => ({
            kind: "video" as const,
            url,
            poster: leadPoster,
          })),
          ...photos.slice(1).map((url, index) => ({
            kind: "photo" as const,
            url,
            photoNumber: index + 2,
          })),
        ]
      : videos.map((url) => ({
          kind: "video" as const,
          url,
          poster: leadPoster,
        }));
  const videoRef = useRef<HTMLVideoElement>(null);
  // Full screen shows this whole frame, with arrows to the photos, not the video alone.
  const mediaFrameRef = useRef<HTMLDivElement>(null);
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const activeMedia = mediaItems[activeMediaIndex] ?? null;
  const [isDescExpanded, setIsDescExpanded] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxStart, setLightboxStart] = useState(0);
  const wasPlayingRef = useRef(false);
  const canPrevious = activeMediaIndex > 0;
  const canNext = activeMediaIndex < mediaItems.length - 1;
  const media = useMediaPlaying(`${activeMediaIndex}:${activeMedia?.url ?? ""}`);

  function goTo(index: number) {
    if (index >= 0 && index < mediaItems.length) {
      setActiveMediaIndex(index);
    }
  }

  const swipeHandlers = useHorizontalSwipeNavigation({
    canPrevious,
    canNext,
    onPrevious: () => goTo(activeMediaIndex - 1),
    onNext: () => goTo(activeMediaIndex + 1),
  });

  const openLightbox = (idx: number) => {
    leaveFullscreen();
    const v = videoRef.current;
    wasPlayingRef.current = v ? !v.paused : false;
    setLightboxStart(idx);
    setLightboxOpen(true);
    v?.pause();
  };

  const closeLightbox = () => {
    setLightboxOpen(false);
    if (videoRef.current && wasPlayingRef.current) {
      videoRef.current.play().catch(() => {});
    }
  };

  // ProfileVideoPlayer registers the hero video with the global playback
  // manager itself and respects autoPlayOnMobile, reduced motion, data saver
  // and user pause.
  const contactMethods = promotion.contact_methods ?? [];
  const canCall =
    showContactActions &&
    contactMethods.includes("call") &&
    Boolean(contactPhone(advertiserProfile?.phone));
  const canWhatsapp =
    showContactActions &&
    contactMethods.includes("whatsapp") &&
    Boolean(contactPhone(advertiserProfile?.phone));
  // Visitors don't get the number in the page; they reveal it in the contact card.
  const advertiserRevealable =
    showContactActions && !advertiserProfile?.phone && advertiserProfile?.has_phone
      ? { phone: contactMethods.includes("call"), whatsapp: contactMethods.includes("whatsapp") }
      : null;
  // The organiser's main button, else Buy tickets (the Events default) when
  // there is a tickets link. Contacts count only where visitors may use them.
  const mainAction = shownMainAction("events", null, promotion.event_details?.primary_action, {
    contactMethods: showContactActions ? contactMethods : [],
    website: promotion.event_details?.website,
    ticketsUrl: promotion.event_details?.tickets_url,
  });
  const showStickyBar =
    layoutMode === "public" &&
    (canCall ||
      canWhatsapp ||
      Boolean(advertiserRevealable) ||
      mainAction === "website" ||
      mainAction === "tickets" ||
      mainAction === "enquiry");
  const eventState =
    nowMs == null ? null : getEventState(promotion.start_date, promotion.end_date, nowMs);
  const rawCategoryLabel = getPromotionCategoryDisplayLabel(
    promotion.category_key,
    promotion.category
  );
  // Legacy rows can carry a bare key ("events", "food_market"); never show those raw.
  const categoryLabel =
    rawCategoryLabel && /^[a-z0-9_]+$/.test(rawCategoryLabel)
      ? humanizeKey(rawCategoryLabel)
      : rawCategoryLabel;
  const trustLevel = advertiserProfile
    ? computeTrustLevel(readAccountVerificationStatus(advertiserProfile))
    : 0;
  // The business's verified position is the advertiser's only when they own
  // it (a business can change hands after the advert was linked).
  const advertiserOwnsBusiness = Boolean(
    linkedBusiness?.owner_id && linkedBusiness.owner_id === promotion.owner_id
  );
  const advertiserPosition = advertiserOwnsBusiness ? (
    <VerifiedPosition
      position={linkedBusiness?.owner_position_title}
      source={linkedBusiness?.owner_verified_role}
    />
  ) : null;
  // The advertiser's ID badge, only once their ID is reviewed: buyers never
  // see an account state such as "Pending review".
  const advertiserIdBadge = (
    <BusinessStickers state={{ idReviewed: trustLevel >= ID_REVIEWED_TRUST_LEVEL }} />
  );
  // The ID badge sits with the advertiser; the card adds CIPC and Seen.
  // Inside the business link, so the patches show without their explanation.
  const linkedStickers = linkedBusiness ? (
    <BusinessStickers
      interactive={false}
      state={{
        idReviewed: false,
        cipcCheckedAt: linkedBusiness.cipc_verified_at,
        seenAt: linkedBusiness.seen_verified_at,
        seenMethod: linkedBusiness.seen_method,
        seenCity: linkedBusiness.seen_city,
      }}
    />
  ) : null;

  // Countdown to event start (upcoming) or end (ongoing)
  const countdownTarget =
    eventState === "upcoming"
      ? promotion.start_date
      : eventState === "ongoing"
        ? promotion.end_date
        : null;
  const eventTypeLabel = promotion.event_details?.event_type
    ? (EVENT_TYPES.find((t) => t.value === promotion.event_details?.event_type)?.label ??
      humanizeKey(promotion.event_details.event_type))
    : null;
  const venueLabel = promotion.event_details?.venue_name ?? null;
  // Date and the time the organiser chose, with the finish when it differs.
  const whenLabel = formatEventWhen(promotion.start_date, promotion.end_date);
  // The tiers are listed further down; up here the cheapest price says more:
  // the lowest of the entry price ("Entry price from") and the ticket tiers.
  const tierPrices = (promotion.event_details?.ticket_tiers ?? []).map(
    (tier) => tier.price_cents ?? 0
  );
  const paidPrices = [...tierPrices, promotion.price_cents ?? 0].filter((cents) => cents > 0);
  const ticketSummary =
    paidPrices.length > 0
      ? `From ${formatZARShort(Math.min(...paidPrices))}`
      : tierPrices.length > 0 || promotion.price_cents === 0
        ? "Free entry"
        : promotion.event_details?.tickets_url
          ? "Tickets available"
          : null;
  // The showroom card's price line: the cheapest ticket or "Free entry", else the advert's price.
  const captionPrice =
    tierPrices.length > 0
      ? ticketSummary
      : promotion.price_cents != null && promotion.price_cents > 0
        ? describeListingPrice({ category: null, price_cents: promotion.price_cents }).label
        : null;
  const captionLogoUrl = promotion.logo_url ?? linkedBusiness?.logo_url ?? null;

  const calendarUrl = buildEventCalendarUrl({
    title: promotion.title,
    description: promotion.description,
    start_date: promotion.start_date,
    end_date: promotion.end_date,
    venueName: promotion.event_details?.venue_name,
    location: [
      promotion.location_address,
      promotion.location_town,
      promotion.location_city,
      promotion.location_province,
    ],
  });

  return (
    <article
      data-layout-mode={layoutMode}
      className={
        isReviewLayout
          ? "grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:gap-6"
          : showStickyBar
            ? "grid grid-cols-1 gap-4 pb-24 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:gap-6 lg:pb-0"
            : "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:gap-6"
      }
    >
      {activeMedia ? (
        <div className={isReviewLayout ? "space-y-4 2xl:w-[20rem]" : "space-y-4 lg:w-[20rem]"}>
          <SideMediaArrows
            onPrevious={() => goTo(activeMediaIndex - 1)}
            onNext={() => goTo(activeMediaIndex + 1)}
            canPrevious={canPrevious}
            canNext={canNext}
            hidden={mediaItems.length < 2}
            className={`mx-auto w-full max-w-[280px] sm:max-w-[320px] ${
              isReviewLayout ? "2xl:max-w-none" : "lg:max-w-none"
            }`}
          >
            <div
              className="w-full overflow-hidden rounded-[28px] border border-slate-200/70 bg-black shadow-[0_35px_80px_-48px_rgba(15,23,42,0.55)]"
              {...swipeHandlers}
              {...media.handlers}
            >
              <div
                ref={mediaFrameRef}
                className={cn(
                  "relative aspect-[9/16] overflow-hidden bg-black touch-pan-y",
                  // The sticky contact bar is public-only; previews keep the full frame.
                  !isReviewLayout && POST_MEDIA_FIRST_SCREEN_HEIGHT
                )}
              >
                {activeMedia.kind === "video" ? (
                  <VideoViewTracker
                    targetId={promotion.id}
                    targetType="promotion"
                    surface="detail"
                    enabled={shouldTrackView}
                  >
                    <ProfileVideoPlayer
                      ref={videoRef}
                      src={normalizeVideoUrl(activeMedia.url)}
                      poster={
                        activeMedia.poster ? normalizeMediaUrl(activeMedia.poster) : undefined
                      }
                      prioritizePoster={activeMediaIndex === 0}
                      posterSizes="(max-width: 640px) 320px, 320px"
                      autoPlayOnMobile={false}
                      title={promotion.title}
                      mediaFit="contain"
                      videoClassName="bg-black object-contain"
                      skipSeconds={10}
                      showErrorState
                      fullscreenTargetRef={mediaFrameRef}
                    />
                  </VideoViewTracker>
                ) : (
                  <button
                    type="button"
                    className="relative h-full w-full cursor-zoom-in"
                    onClick={() => openLightbox(activeMediaIndex)}
                    aria-label={`View ${promotion.title} photo fullscreen`}
                  >
                    <Image
                      src={normalizeMediaUrl(activeMedia.url)}
                      alt={promotion.title}
                      fill
                      className="bg-black object-contain"
                      sizes="(max-width: 640px) 320px, 320px"
                      priority
                      fetchPriority="high"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/5 to-transparent" />
                    <div className="absolute bottom-4 right-4 z-10 rounded-full bg-black/50 p-2 text-white">
                      <Maximize2 className="h-5 w-5" />
                    </div>
                  </button>
                )}

                {/* Over a video nothing but its controls: the chips follow under it, by the title. */}
                {activeMedia.kind !== "video" ? (
                  <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                    <Badge className="bg-black/50 text-white border-0">Event</Badge>
                    {eventState && (
                      <Badge className={`${EVENT_STATE_BADGE[eventState].className} border-0`}>
                        {EVENT_STATE_BADGE[eventState].label}
                      </Badge>
                    )}
                  </div>
                ) : null}

                {/* Arrows lead to the other photos and videos, in the page and in full screen. */}
                {mediaItems.length > 1 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => goTo(activeMediaIndex - 1)}
                      disabled={!canPrevious}
                      className="absolute left-3 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:invisible lg:flex [:fullscreen_&]:flex"
                      aria-label="Previous photo or video"
                      data-carousel-control="true"
                    >
                      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => goTo(activeMediaIndex + 1)}
                      disabled={!canNext}
                      className="absolute right-3 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:invisible lg:flex [:fullscreen_&]:flex"
                      aria-label="Next photo or video"
                      data-carousel-control="true"
                    >
                      <ChevronRight className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </>
                ) : null}

                <PostMediaCaption
                  eyebrow={captionPrice}
                  title={promotion.title}
                  // The card's place: the town, else the province.
                  location={promotion.location_city || promotion.location_province}
                  logoUrl={captionLogoUrl}
                  overVideo={activeMedia.kind === "video"}
                  playing={media.playing}
                />

                {/* On phones the logo sits in the caption, as on the showroom card. */}
                {activeMedia.kind !== "video" &&
                  (promotion.logo_url || linkedBusiness?.logo_url) && (
                    <div className="absolute bottom-4 left-4 h-12 w-12 overflow-hidden rounded-xl border border-white/20 bg-white shadow-md max-md:hidden">
                      <Image
                        src={normalizeMediaUrl((promotion.logo_url ?? linkedBusiness?.logo_url)!)}
                        alt={`${promotion.title} logo`}
                        width={48}
                        height={48}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  )}
              </div>
            </div>
          </SideMediaArrows>

          {mediaItems.length > 1 && (
            <div
              className={`mx-auto flex w-full max-w-[320px] gap-2 overflow-x-auto pb-1 ${
                isReviewLayout ? "2xl:max-w-none" : "lg:max-w-none"
              }`}
            >
              {mediaItems.map((item, index) => {
                if (index === activeMediaIndex) return null;
                const isVideo = item.kind === "video";
                return (
                  <button
                    key={`${item.kind}-${index}`}
                    type="button"
                    onClick={() => goTo(index)}
                    className="group relative aspect-[9/16] w-20 shrink-0 overflow-hidden rounded-2xl ring-2 ring-transparent transition-all hover:shadow-md hover:ring-brand-blue/50"
                    aria-label={
                      isVideo
                        ? `View video ${index + 1}`
                        : `View photo ${item.photoNumber ?? index + 1}`
                    }
                    data-carousel-control="true"
                  >
                    {isVideo ? (
                      <>
                        {item.poster ? (
                          <Image
                            src={normalizeMediaUrl(item.poster)}
                            alt={`${promotion.title} video thumbnail`}
                            fill
                            className="bg-black object-contain transition-transform group-hover:scale-105"
                            sizes="80px"
                            fetchPriority="low"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-black" />
                        )}
                        <div className="absolute inset-0 bg-black/25" />
                        <div className="absolute inset-0 flex items-center justify-center">
                          <div className="rounded-full bg-white/90 p-2 shadow-lg backdrop-blur-sm">
                            <Play className="h-4 w-4 text-black fill-black" />
                          </div>
                        </div>
                      </>
                    ) : (
                      <Image
                        src={normalizeMediaUrl(item.url)}
                        alt={`${promotion.title} photo ${item.photoNumber ?? index + 1}`}
                        fill
                        className="bg-black object-contain transition-transform group-hover:scale-105"
                        sizes="80px"
                        fetchPriority="low"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      <div
        className={cn(
          "space-y-4",
          !activeMedia && (isReviewLayout ? "2xl:col-span-2" : "lg:col-span-2")
        )}
      >
        <EventCountdown
          targetDate={countdownTarget}
          label={eventState === "upcoming" ? "Starts in" : "Ends in"}
          calendarUrl={calendarUrl}
        />
        {/* ═══ TITLE BAR — fallback when no media hero ═══ */}
        {!activeMedia && (
          <div>
            <TitleTag className="font-display text-xl font-bold leading-tight sm:text-2xl">
              {promotion.title}
            </TitleTag>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge className="bg-black/70 text-white backdrop-blur-sm border-0">Event</Badge>
              {eventState && (
                <Badge className={`${EVENT_STATE_BADGE[eventState].className} border-0`}>
                  {EVENT_STATE_BADGE[eventState].label}
                </Badge>
              )}
              <span className="flex items-center gap-1">
                <MapPin className="h-3 w-3" />
                {placeLine([
                  promotion.location_town,
                  promotion.location_city,
                  promotion.location_province,
                ])}
              </span>
              {paidPrices.length > 0 && (
                <span className="font-bold">
                  {ticketSummary}
                  {promotion.price_negotiable && (
                    <span className="ml-1 text-xs font-normal text-brand-green">Negotiable</span>
                  )}
                </span>
              )}
            </div>
          </div>
        )}
        <div className="space-y-4">
          <Card className="surface-card elev-sm">
            <CardContent className="space-y-4 p-5">
              {/* Without media the title bar above already shows the title. */}
              {activeMedia ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    {/* The logo leaves the video, so it sits beside the title here. */}
                    {activeMedia.kind === "video" && captionLogoUrl ? (
                      <Image
                        src={normalizeMediaUrl(captionLogoUrl)}
                        alt=""
                        width={48}
                        height={48}
                        className="h-12 w-12 shrink-0 rounded-xl border border-border bg-white object-contain p-1"
                      />
                    ) : null}
                    <TitleTag className="min-w-0 break-words font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
                      {promotion.title}
                    </TitleTag>
                  </div>
                  {activeMedia.kind === "video" ? (
                    <div className="flex flex-wrap gap-1.5" data-event-chips>
                      <Badge variant="secondary">Event</Badge>
                      {eventState && (
                        <Badge className={`${EVENT_STATE_BADGE[eventState].className} border-0`}>
                          {EVENT_STATE_BADGE[eventState].label}
                        </Badge>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {/* The organiser's links, under the title: on a phone's first screen. */}
              <PostTopLinks
                website={promotion.event_details?.website}
                social={promotion.event_details?.social_links}
                tickets={promotion.event_details?.tickets_url}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {whenLabel ? (
                  <div className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
                    <p className="text-xs font-semibold text-muted-foreground">When</p>
                    <p className="mt-1 text-sm font-medium">
                      <time dateTime={promotion.start_date ?? undefined}>{whenLabel}</time>
                    </p>
                  </div>
                ) : null}
                {venueLabel ? (
                  <div className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
                    <p className="text-xs font-semibold text-muted-foreground">Venue</p>
                    <p className="mt-1 text-sm font-medium">{venueLabel}</p>
                  </div>
                ) : null}
                {eventTypeLabel ? (
                  <div className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
                    <p className="text-xs font-semibold text-muted-foreground">Event type</p>
                    <p className="mt-1 text-sm font-medium">{eventTypeLabel}</p>
                  </div>
                ) : null}
                {ticketSummary ? (
                  <div className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
                    <p className="text-xs font-semibold text-muted-foreground">Tickets</p>
                    <p className="mt-1 text-sm font-medium">
                      {ticketSummary}
                      {paidPrices.length > 0 &&
                      tierPrices.length === 0 &&
                      promotion.event_details?.event_type
                        ? " per " + eventPrompts(promotion.event_details.event_type).unit
                        : ""}
                    </p>
                  </div>
                ) : null}
              </div>
              <DirectionsLink url={promotion.event_details?.map_directions} />
              {(promotion.location_city || promotion.location_province) && (
                <div className="flex items-start gap-2 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>
                    {promotion.location_address ? (
                      <span className="block font-medium text-foreground">
                        {promotion.location_address}
                      </span>
                    ) : null}
                    {placeLine([
                      promotion.location_town,
                      promotion.location_city,
                      promotion.location_province,
                    ])}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ═══ CONTACT ACTIONS — mobile-first, above details ═══ */}
          {showContactActions && (
            <div className="lg:hidden">
              <Card>
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-green text-sm font-bold text-white">
                    {advertiserProfile?.display_name?.charAt(0)?.toUpperCase() || "A"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">
                      {advertiserProfile?.display_name || "Account name unavailable"}
                    </p>
                    {advertiserPosition}
                    {advertiserIdBadge}
                  </div>
                </CardContent>
              </Card>
              <div id="contact" className="mt-2 scroll-mt-24">
                <PromotionContactActions
                  promotionId={promotion.id}
                  promotionTitle={promotion.title}
                  contactMethods={contactMethods}
                  advertiserPhone={
                    contactMethods.includes("call") ? (advertiserProfile?.phone ?? null) : null
                  }
                  advertiserWhatsapp={
                    contactMethods.includes("whatsapp") ? (advertiserProfile?.phone ?? null) : null
                  }
                  revealable={advertiserRevealable}
                />
              </div>
            </div>
          )}

          {/* ═══ DESCRIPTION — condensed ═══ */}
          {promotion.description && (
            <div className="space-y-1">
              <p
                id="promotion-description"
                className={`whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground ${
                  !isDescExpanded ? "line-clamp-2" : ""
                }`}
              >
                {promotion.description}
              </p>
              {promotion.description.length > 100 && (
                <button
                  type="button"
                  aria-expanded={isDescExpanded}
                  aria-controls="promotion-description"
                  onClick={() => setIsDescExpanded(!isDescExpanded)}
                  className="text-sm font-medium text-brand-blue hover:underline"
                >
                  {isDescExpanded ? "Show less" : "Read more"}
                </button>
              )}
            </div>
          )}

          {/* ═══ DETAILS — collapsible single section ═══ */}
          <div className="rounded-xl border">
            <button
              type="button"
              aria-expanded={isDetailsOpen}
              aria-controls="promotion-details-panel"
              onClick={() => setIsDetailsOpen(!isDetailsOpen)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold"
            >
              Details
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform ${
                  isDetailsOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {isDetailsOpen && (
              <div id="promotion-details-panel" className="border-t px-4 py-3">
                <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-2">
                  <dt className="text-muted-foreground">Type</dt>
                  <dd className="font-medium">Event</dd>

                  {categoryLabel && (
                    <>
                      <dt className="text-muted-foreground">Category</dt>
                      <dd className="font-medium">{categoryLabel}</dd>
                    </>
                  )}

                  <dt className="text-muted-foreground">Views</dt>
                  <dd className="flex items-center gap-1 font-medium">
                    <Eye className="h-3 w-3" />
                    {viewCount}
                  </dd>
                </dl>

                {/* Public visitors have the contact buttons; only the owner's preview lists them. */}
                {showContactSummary && contactMethods.length > 0 && (
                  <div className="mt-3 border-t pt-3">
                    <p className="text-xs font-medium text-muted-foreground">
                      Saved contact methods
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {contactMethods.map((method) => (
                        <Badge key={method} variant="outline" className="capitalize text-xs">
                          {CONTACT_METHOD_LABELS[method] ?? method}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ═══ EVENT DETAILS — venue, tickets, accessibility ═══ */}
          {promotion.event_details &&
            (() => {
              const ed = promotion.event_details!;
              const ageLabel = ed.age_restriction
                ? (EVENT_AGE_RESTRICTIONS.find((a) => a.value === ed.age_restriction)?.label ??
                  humanizeKey(ed.age_restriction))
                : null;
              // Dress code, recurring and group discounts are no longer shown.
              const entryFacts = eventEntryFacts(ed);
              const checksId = eventChecksId(ed.age_restriction);
              const hasContent =
                ed.venue_capacity ||
                (ed.ticket_tiers && ed.ticket_tiers.length > 0) ||
                ed.tickets_url ||
                ed.age_restriction ||
                ed.lineup ||
                ed.parking_available != null ||
                ed.accessibility?.length ||
                ed.food_drinks_available != null ||
                ed.bring_your_own ||
                ed.rain_policy ||
                ed.early_bird_deadline ||
                entryFacts.length > 0;
              if (!hasContent) return null;
              return (
                <Card>
                  <CardContent className="space-y-4 p-4 text-sm">
                    <h2 className="flex items-center gap-2 font-semibold">
                      <Music2 className="h-4 w-4 text-muted-foreground" />
                      Event details
                    </h2>

                    <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
                      {typeof ed.venue_capacity === "number" && (
                        <>
                          <dt className="flex items-center gap-1 text-muted-foreground">
                            <Users className="h-3 w-3" /> Capacity
                          </dt>
                          <dd className="font-medium">{formatRandAmount(ed.venue_capacity)}</dd>
                        </>
                      )}

                      {ageLabel && (
                        <>
                          <dt className="text-muted-foreground">Age restriction</dt>
                          <dd className="font-medium">{ageLabel}</dd>
                        </>
                      )}

                      {entryFacts.map((fact) => (
                        <Fragment key={fact.label}>
                          <dt className="text-muted-foreground">{fact.label}</dt>
                          <dd className="font-medium">{fact.value}</dd>
                        </Fragment>
                      ))}

                      {/* Unticked only means "not stated", so only a yes is shown. */}
                      {ed.parking_available === true && (
                        <>
                          <dt className="text-muted-foreground">Parking</dt>
                          <dd className="font-medium">Available</dd>
                        </>
                      )}

                      {ed.food_drinks_available === true && (
                        <>
                          <dt className="flex items-center gap-1 text-muted-foreground">
                            <UtensilsCrossed className="h-3 w-3" /> Food &amp; drinks
                          </dt>
                          <dd className="font-medium">Available</dd>
                        </>
                      )}

                      {ed.rain_policy && (
                        <>
                          <dt className="text-muted-foreground">Rain policy</dt>
                          <dd className="font-medium">
                            {EVENT_RAIN_POLICY_LABELS[ed.rain_policy] ?? ed.rain_policy}
                          </dd>
                        </>
                      )}

                      {ed.early_bird_deadline && (
                        <>
                          <dt className="text-muted-foreground">Early-bird deadline</dt>
                          <dd className="font-medium">{formatLooseDate(ed.early_bird_deadline)}</dd>
                        </>
                      )}
                    </dl>

                    {checksId && <p className="font-medium">{EVENT_ID_CHECK_LINE}</p>}

                    {ed.lineup && (
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Lineup / Performers</p>
                        <p className="whitespace-pre-wrap font-medium">{ed.lineup}</p>
                      </div>
                    )}

                    {ed.ticket_tiers && ed.ticket_tiers.length > 0 && (
                      <div className="space-y-2">
                        <p className="flex items-center gap-1 text-muted-foreground">
                          <Ticket className="h-3 w-3" /> Tickets
                        </p>
                        <div className="divide-y rounded-lg border">
                          {ed.ticket_tiers.map((tier: TicketTier, i: number) => (
                            <div
                              key={i}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                            >
                              <span className="font-medium">{tier.name}</span>
                              <span className="font-bold">
                                {tier.price_cents != null && tier.price_cents > 0
                                  ? formatZARShort(tier.price_cents)
                                  : "Free"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {ed.tickets_url && (
                      <Button asChild variant="outline" className="w-full gap-2">
                        <a
                          href={safeExternalHref(ed.tickets_url)}
                          target="_blank"
                          rel="noopener noreferrer nofollow ugc"
                        >
                          <Globe className="h-4 w-4" />
                          Buy tickets
                        </a>
                      </Button>
                    )}

                    {ed.accessibility && ed.accessibility.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-muted-foreground">Accessibility</p>
                        <div className="flex flex-wrap gap-1.5">
                          {ed.accessibility.map((a) => (
                            <Badge key={a} variant="outline" className="text-xs">
                              {a}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}

                    {ed.bring_your_own && (
                      <div className="space-y-1">
                        <p className="text-muted-foreground">What to bring</p>
                        <p className="font-medium">{ed.bring_your_own}</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })()}

          {/* ═══ EVENT MAP PIN (the website and social links show under the title) ═══ */}
          {(() => {
            const ed = promotion.event_details;
            if (!ed?.map_directions) return null;
            return (
              <Card>
                <CardContent className="space-y-3 p-4 text-sm">
                  {ed.map_directions && (
                    <Button asChild variant="outline" className="w-full gap-2 sm:w-auto">
                      <a
                        href={safeExternalHref(ed.map_directions)}
                        target="_blank"
                        rel="noopener noreferrer nofollow ugc"
                      >
                        <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        Open location pin
                      </a>
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })()}
        </div>

        {/* ═══ LINKED BUSINESS + POSTED — mobile only ═══ */}
        {!isReviewLayout && (
          <div className="space-y-3 lg:hidden">
            {linkedBusiness && (
              <Link
                href={`/mzansi-business/${linkedBusiness.id}`}
                className="flex items-center gap-3 rounded-xl border p-3 transition-opacity hover:opacity-80"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-blue/10">
                  {linkedBusiness.logo_url ? (
                    <Image
                      src={normalizeMediaUrl(linkedBusiness.logo_url)}
                      alt={linkedBusiness.business_name}
                      width={32}
                      height={32}
                      className="object-contain"
                    />
                  ) : (
                    <Building2 className="h-4 w-4 text-brand-blue" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <p className="break-words text-sm font-medium">
                      {linkedBusiness.business_name}
                    </p>
                    {linkedStickers}
                  </div>
                  <p className="text-[13px] text-link">View Business</p>
                </div>
              </Link>
            )}
            <p className="text-center text-xs text-muted-foreground">
              Posted{" "}
              <time dateTime={promotion.created_at}>{formatSaLongDate(promotion.created_at)}</time>
            </p>
          </div>
        )}
      </div>

      {/* ═══ SIDEBAR — desktop only (mobile contact shown above) ═══ */}
      <div className={isReviewLayout ? "space-y-4 2xl:col-span-2" : "hidden space-y-4 lg:block"}>
        {/* Price card (when no media overlay) */}
        {promotion.price_cents != null &&
          promotion.price_cents > 0 &&
          photos.length === 0 &&
          videos.length === 0 && (
            <Card>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-2xl font-bold">
                    {formatZARShort(promotion.price_cents)}
                  </span>
                  {promotion.price_negotiable && (
                    <Badge variant="outline" className="text-brand-green">
                      Negotiable
                    </Badge>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

        {/* Advertiser card */}
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-green text-sm font-bold text-white">
                {advertiserProfile?.display_name?.charAt(0)?.toUpperCase() || "A"}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {advertiserProfile?.display_name || "Account name unavailable"}
                </p>
                {advertiserPosition}
                {advertiserIdBadge}
              </div>
            </div>

            <Separator />

            {showContactActions ? (
              <PromotionContactActions
                promotionId={promotion.id}
                promotionTitle={promotion.title}
                contactMethods={contactMethods}
                advertiserPhone={
                  contactMethods.includes("call") ? (advertiserProfile?.phone ?? null) : null
                }
                advertiserWhatsapp={
                  contactMethods.includes("whatsapp") ? (advertiserProfile?.phone ?? null) : null
                }
                revealable={advertiserRevealable}
              />
            ) : (
              <div className="space-y-2 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">Your preview — only you can see this</p>
                <p>Public contact actions appear after approval.</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Linked business */}
        {linkedBusiness && (
          <Card>
            <CardContent className="space-y-3 p-4">
              <Link
                href={`/mzansi-business/${linkedBusiness.id}`}
                className="flex items-center gap-3 transition-opacity hover:opacity-80"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-blue/10">
                  {linkedBusiness.logo_url ? (
                    <Image
                      src={normalizeMediaUrl(linkedBusiness.logo_url)}
                      alt={linkedBusiness.business_name}
                      width={32}
                      height={32}
                      className="object-contain"
                    />
                  ) : (
                    <Building2 className="h-4 w-4 text-brand-blue" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <p className="break-words text-sm font-medium">
                      {linkedBusiness.business_name}
                    </p>
                    {linkedStickers}
                  </div>
                  <p className="text-[13px] text-link">View Business</p>
                </div>
              </Link>
            </CardContent>
          </Card>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Posted{" "}
          <time dateTime={promotion.created_at}>{formatSaLongDate(promotion.created_at)}</time>
        </p>
      </div>

      {/* ═══ MEDIA LIGHTBOX ═══ */}
      <VideoViewTracker
        targetId={promotion.id}
        targetType="promotion"
        surface="lightbox"
        enabled={shouldTrackView}
      >
        <MediaLightbox
          items={mediaItems.map((m) => ({
            url: m.url,
            kind: m.kind,
            poster: m.kind === "video" ? (m.poster ?? undefined) : undefined,
          }))}
          startIndex={lightboxStart}
          isOpen={lightboxOpen}
          onClose={closeLightbox}
        />
      </VideoViewTracker>

      {showStickyBar && (
        <MainActionBar
          action={mainAction}
          actionOrder={promotion.event_details?.action_order}
          who="organiser"
          phone={canCall ? contactPhone(advertiserProfile?.phone) : null}
          whatsapp={
            canWhatsapp && advertiserProfile?.phone
              ? whatsappLink(
                  advertiserProfile.phone,
                  promotion.title,
                  `/tourism-events/${promotion.id}`
                )
              : null
          }
          revealable={advertiserRevealable}
          contact={promotionContactConfig(promotion.id, promotion.title)}
          enquiry={
            showContactActions &&
            (contactMethods.includes("form") || contactMethods.includes("in_app"))
              ? promotionContactConfig(promotion.id, promotion.title)
              : null
          }
          website={promotion.event_details?.website}
          tickets={promotion.event_details?.tickets_url}
        />
      )}
    </article>
  );
}
