"use client";

import { TrustPatch } from "@/components/trust/trust-patch";
import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import { feedSourceAttribute } from "@/lib/feed/session";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Calendar, Eye, MapPin } from "lucide-react";
import { BusinessStickers } from "@/components/trust/business-stickers";
import { ID_REVIEWED_TRUST_LEVEL } from "@/lib/business-verification/public";
import { initialsOf } from "@/lib/utils/initials";
import { contactPhone, whatsappLink } from "@/lib/utils/contact-links";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { ListingCard } from "@/components/listings/listing-card";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { readOwnerId } from "@/lib/account/compat";
import { formatSaLongDate } from "@/lib/utils/format";
import { ListingDetailClient } from "@/app/listing/[id]/client";
import { ListingContactActions } from "@/app/listing/[id]/listing-contact-actions";
import { getListingConditionLabel } from "@/lib/constants/listing-condition";
import { ErrorBoundary } from "@/components/shared/error-boundary";
import { MainActionBar } from "@/components/listings/main-action-bar";
import { listingContactConfig } from "@/components/listings/contact-action-configs";
import { resolveMainAction } from "@/lib/business/main-action";
import {
  buildListingFacts,
  describeListingPrice,
  getListingCategoryLabel,
  getListingDetailsHeading,
  humanizeKey,
  isListingPriceNegotiable,
  LISTING_CONTACT_METHOD_LABELS,
} from "@/lib/presentation/listing-facts";
import { normalizeMediaUrl } from "@/lib/utils/media-url";
import type { AccountVerificationStatus } from "@/types/enums";
import { placeLine } from "@/lib/utils/place-line";
import { POST_MEDIA_FIRST_SCREEN_HEIGHT } from "@/components/listings/poster-caption";
import { DirectionsLink, PostTopLinks } from "@/components/listings/post-links";
import {
  JOB_SAFETY_LINE,
  MEET_SAFELY_LINE,
  meetsInPublic,
} from "@/lib/domains/listings/market-extras";

export interface ListingDetailRecord {
  seen_verified_at?: string;
  id: string;
  owner_id?: string | null;
  title: string;
  description: string | null;
  price_cents: number | null;
  /** "amount" | "free" | "on_request" (live backend); absent on older records. */
  price_mode?: string | null;
  price_negotiable: boolean;
  category: string | null;
  condition: string | null;
  attributes: Record<string, unknown> | null;
  photos: string[] | null;
  videos: string[] | null;
  video_thumbnail: string | null;
  logo_url?: string | null;
  location_province: string | null;
  location_city: string | null;
  location_suburb: string | null;
  /** Private: never loaded into public pages (the form promises it stays private). */
  location_address?: string | null;
  contact_methods: string[] | null;
  view_count?: number | null;
  created_at: string;
  /** The seller's links (presentation website / social_links). */
  website?: string | null;
  social_links?: Record<string, string | null | undefined> | null;
  /** The seller's main button (presentation primary_action). */
  map_directions?: string | null;
  action_order?: unknown;
  primary_action?: string | null;
  media_width?: number | null;
  media_height?: number | null;
  focal_x?: number | null;
  focal_y?: number | null;
}

export interface ListingSellerRecord {
  display_name: string | null;
  location_province: string | null;
  location_city: string | null;
  account_verification_status: AccountVerificationStatus | null;
  phone?: string | null;
  masked_phone_public?: string | null;
  /** The seller has a number any visitor can reveal. */
  has_phone?: boolean;
}

export interface SimilarListingRow {
  id: string;
  title: string;
  price_cents: number | null;
  price_mode?: string | null;
  price_negotiable: boolean;
  condition: string | null;
  photos: string[];
  videos?: string[] | null;
  video_thumbnail?: string | null;
  logo_url?: string | null;
  location_province: string;
  location_city: string;
  category: string;
  attributes: Record<string, unknown>;
  focal_x?: number | null;
  focal_y?: number | null;
  media_width?: number | null;
  media_height?: number | null;
  created_at: string;
  boost_until: string | null;
  featured: boolean;
  owner_id?: string | null;
  view_count?: number | null;
  like_count?: number | null;
  viewer_has_liked?: boolean;
}

export interface SimilarSellerRow {
  user_id: string;
  display_name: string;
  account_verification_status: AccountVerificationStatus | null;
}

/** The checked business whose storefront holds this listing (item 17b). */
export interface ListingSellerBusiness {
  id: string;
  name: string;
  /** The business's logo; its initials when it has none. */
  logoUrl?: string | null;
  /** "See all 18 cars". */
  seeAllLabel: string;
  cipcCheckedAt: string | null;
}

export function SimilarListingsSection({
  similarItems,
  similarSellers = new Map<string, SimilarSellerRow>(),
}: {
  similarItems: SimilarListingRow[];
  similarSellers?: Map<string, SimilarSellerRow>;
}) {
  if (similarItems.length === 0) return null;
  return (
    <div className="space-y-3 lg:col-span-2">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">Keep browsing</p>
          <h2 className="font-display text-xl font-semibold">Similar listings</h2>
        </div>
        <Link
          href="/mzansi-market"
          className="text-sm font-medium text-brand-green hover:underline"
        >
          View all
        </Link>
      </div>
      <div
        className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fill,minmax(0,15rem))]"
        data-feed-source={feedSourceAttribute({ kind: "rail", label: "Similar listings" })}
      >
        {similarItems.map((item) => {
          const sellerRow = similarSellers.get(readOwnerId(item) ?? "");
          const videoUrl = item.videos?.[0];
          return (
            <ListingCard
              key={item.id}
              id={item.id}
              title={item.title}
              price={item.price_cents ?? 0}
              priceMode={item.price_mode}
              negotiable={item.price_negotiable}
              imageUrl={videoUrl || item.photos?.[0]}
              posterUrl={item.video_thumbnail || item.photos?.[0] || undefined}
              isVideo={Boolean(videoUrl)}
              province={item.location_province}
              city={item.location_city}
              category={item.category}
              attributes={item.attributes}
              condition={item.condition ?? undefined}
              createdAt={item.created_at}
              ownerTrustLevel={
                sellerRow ? computeTrustLevel(sellerRow.account_verification_status) : 0
              }
              viewCount={item.view_count ?? undefined}
              featured={item.featured}
              logoUrl={item.logo_url}
              focalX={item.focal_x}
              focalY={item.focal_y}
              mediaWidth={item.media_width}
              mediaHeight={item.media_height}
            />
          );
        })}
      </div>
    </div>
  );
}

export function ListingDetailContent({
  listing,
  seller,
  showContactActions = true,
  showSimilarListings = true,
  similarItems = [],
  similarSellers = new Map<string, SimilarSellerRow>(),
  similarListingsSlot,
  photoCount,
  trackView = true,
  layoutMode = "public",
  sellerBusiness = null,
}: {
  listing: ListingDetailRecord;
  seller: ListingSellerRecord | null;
  /** Shown in place of the seller's short name, with a link to its stock. */
  sellerBusiness?: ListingSellerBusiness | null;
  showContactActions?: boolean;
  showSimilarListings?: boolean;
  similarItems?: SimilarListingRow[];
  similarSellers?: Map<string, SimilarSellerRow>;
  /** Optional server-streamed slot for Similar listings (used by /listing/[id]). */
  similarListingsSlot?: ReactNode;
  photoCount?: number;
  trackView?: boolean;
  layoutMode?: "public" | "review";
}) {
  const isReviewLayout = layoutMode === "review";
  // Create/edit previews already have a page h1.
  const TitleTag = isReviewLayout ? "h2" : "h1";
  // Previews show the poster's own account; the trust badge only makes sense publicly.
  const trustLevel =
    seller && !isReviewLayout
      ? computeTrustLevel(seller.account_verification_status ?? null)
      : null;
  const createdAt = formatSaLongDate(listing.created_at);
  const categoryLabel = getListingCategoryLabel(listing.category);
  const contactMethodLabels = Array.from(
    new Set(
      (listing.contact_methods ?? []).map(
        (method) => LISTING_CONTACT_METHOD_LABELS[method] ?? humanizeKey(method)
      )
    )
  );
  const detailsHeading = getListingDetailsHeading(listing.category);
  const price = describeListingPrice(listing);
  const priceNegotiable = isListingPriceNegotiable(listing, price);
  const sellerInitial = seller?.display_name?.charAt(0)?.toUpperCase() || "S";
  const sellerPhone = contactPhone(seller?.phone);
  const sellerWhatsappUrl = whatsappLink(seller?.phone, listing.title, `/listing/${listing.id}`);
  const canCall =
    showContactActions &&
    Boolean(sellerPhone) &&
    Boolean(listing.contact_methods?.includes("call"));
  const canWhatsapp =
    showContactActions &&
    Boolean(sellerWhatsappUrl) &&
    Boolean(listing.contact_methods?.includes("whatsapp"));
  // Numbers aren't in the page for visitors: they reveal them in the contact card.
  const revealable =
    showContactActions && !sellerPhone && seller?.has_phone
      ? {
          phone: Boolean(listing.contact_methods?.includes("call")),
          whatsapp: Boolean(listing.contact_methods?.includes("whatsapp")),
        }
      : null;
  // The seller's main button, else WhatsApp (the Market default) when the
  // listing offers it. Contacts count only where visitors may use them.
  const mainAction = resolveMainAction("market", listing.category, listing.primary_action, {
    contactMethods: showContactActions ? (listing.contact_methods ?? []) : [],
    website: listing.website,
  });
  const showStickyBar =
    layoutMode === "public" &&
    (canCall ||
      canWhatsapp ||
      Boolean(revealable) ||
      mainAction === "website" ||
      mainAction === "enquiry");
  const facts = useMemo(
    () =>
      buildListingFacts({
        category: listing.category,
        attributes: listing.attributes,
      }),
    [listing.category, listing.attributes]
  );
  const [viewCount, setViewCount] = useState(listing.view_count ?? 0);
  const quickFacts = facts.slice(0, 6);
  const detailFacts = facts.slice(6);
  // The meet-safely line sits with the "How the buyer gets it" answer, which is
  // every item category's last question, so the last fact shown.
  const meetSafely = meetsInPublic(listing.attributes) ? (
    <p className="text-xs text-muted-foreground" data-meet-safely>
      {MEET_SAFELY_LINE}
    </p>
  ) : null;
  const deliveryInQuickFacts = detailFacts.length === 0;
  const handleViewRecorded = useCallback(() => {
    setViewCount((currentCount) => currentCount + 1);
  }, []);

  return (
    <>
      <article
        data-layout-mode={layoutMode}
        className={
          isReviewLayout
            ? "grid grid-cols-1 gap-6"
            : showStickyBar
              ? "grid grid-cols-1 gap-6 pb-24 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:items-start lg:pb-0"
              : "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:items-start"
        }
      >
        <div
          className={
            isReviewLayout
              ? "space-y-6 2xl:grid 2xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:items-start 2xl:gap-8 2xl:space-y-0"
              : "space-y-6 lg:col-span-2 lg:grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start lg:gap-8 lg:space-y-0"
          }
        >
          <div
            className={`mx-auto w-full max-w-[280px] sm:max-w-[320px] ${
              isReviewLayout ? "2xl:max-w-none" : "lg:max-w-none"
            }`}
          >
            <ErrorBoundary
              label="ListingDetailClient"
              fallback={
                <div className="aspect-[9/16] rounded-[28px] bg-muted flex items-center justify-center">
                  <p className="text-sm text-muted-foreground">Image failed to load</p>
                </div>
              }
            >
              <ListingDetailClient
                photos={listing.photos ?? []}
                videos={listing.videos ?? []}
                title={listing.title}
                listingId={listing.id}
                videoThumbnail={listing.video_thumbnail}
                photoCount={photoCount}
                heroAspectClassName={cn(
                  "aspect-[9/16]",
                  // The sticky contact bar is public-only; previews keep the full frame.
                  !isReviewLayout && POST_MEDIA_FIRST_SCREEN_HEIGHT
                )}
                heroMediaClassName="bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.22),_rgba(15,23,42,0.96))] object-contain transition-transform duration-500"
                trackView={trackView}
                onViewRecorded={handleViewRecorded}
                caption={{
                  eyebrow: priceNegotiable ? `${price.label} · Negotiable` : price.label,
                  // The card's place: the town, else the province.
                  location: listing.location_city || listing.location_province,
                  logoUrl: listing.logo_url,
                }}
              />
            </ErrorBoundary>
          </div>

          <div className="space-y-5">
            <div className="space-y-3 text-center lg:text-left">
              <div className="flex flex-wrap items-center justify-center gap-2 lg:justify-start">
                {categoryLabel ? (
                  <Badge variant="outline" className="text-[13px]">
                    {categoryLabel}
                  </Badge>
                ) : null}
                {listing.condition ? (
                  <Badge variant="secondary" className="text-[13px]">
                    {getListingConditionLabel(listing.condition)}
                  </Badge>
                ) : null}
                {/* The contact buttons say this already; only a preview without buttons needs it. */}
                {(showContactActions ? [] : contactMethodLabels).map((label) => (
                  <Badge key={label} variant="outline" className="text-[13px]">
                    {label}
                  </Badge>
                ))}
              </div>

              <TitleTag className="break-words font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
                {listing.title}
              </TitleTag>
              {listing.seen_verified_at && (
                <div className="flex items-center gap-2 text-sm font-medium text-link">
                  <TrustPatch kind="seen" size="sm" />
                  Viewed by VerifyMzansi · This item ·{" "}
                  {new Date(listing.seen_verified_at).toLocaleDateString("en-ZA", {
                    timeZone: "Africa/Johannesburg",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-end justify-center gap-3 lg:justify-start">
                <p
                  className={cn(
                    "font-display font-bold leading-none tracking-tight text-brand-green",
                    price.kind === "amount" ? "text-[2rem]" : "text-2xl"
                  )}
                >
                  {price.label}
                </p>
                {priceNegotiable ? (
                  <Badge className="bg-brand-green/10 text-brand-green">Negotiable</Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground lg:justify-start">
                <span className="flex items-center gap-1">
                  <Calendar className="h-4 w-4" />
                  <time dateTime={listing.created_at}>{createdAt}</time>
                </span>
                <span className="flex items-center gap-1">
                  <Eye className="h-4 w-4" />
                  {viewCount} {viewCount === 1 ? "view" : "views"}
                </span>
              </div>

              <DirectionsLink url={listing.map_directions} />
              {/* The seller's links, under the title: on a phone's first screen. */}
              <PostTopLinks
                className="flex justify-center lg:justify-start [&>ul]:justify-center lg:[&>ul]:justify-start"
                website={listing.website}
                social={listing.social_links}
              />
            </div>

            {quickFacts.length > 0 ? (
              <Card className="surface-card elev-sm">
                <CardContent className="space-y-4 p-5">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-muted-foreground">Quick facts</p>
                    <h2 className="font-display text-xl font-semibold">{detailsHeading}</h2>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {quickFacts.map((fact) => (
                      <div
                        key={`${fact.label}-${fact.value}`}
                        className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]"
                      >
                        <p className="text-xs font-semibold text-muted-foreground">{fact.label}</p>
                        <p className="mt-1 text-sm font-medium">{fact.value}</p>
                      </div>
                    ))}
                  </div>
                  {deliveryInQuickFacts ? meetSafely : null}
                </CardContent>
              </Card>
            ) : null}

            {listing.description ? (
              <Card className="surface-card elev-sm">
                <CardContent className="space-y-3 p-5">
                  <h2 className="font-display text-lg font-semibold">Description</h2>
                  <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">
                    {listing.description}
                  </p>
                </CardContent>
              </Card>
            ) : null}

            {listing.category === "jobs_services" ? (
              <p
                role="note"
                className="rounded-2xl border border-meaning-warn/40 bg-meaning-warn/10 px-4 py-3 text-sm font-semibold text-foreground"
              >
                {JOB_SAFETY_LINE}
              </p>
            ) : null}

            {(listing.location_province ||
              listing.location_city ||
              listing.location_suburb ||
              listing.location_address) && (
              <Card className="surface-card elev-sm">
                <CardContent className="space-y-3 p-5">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <p className="font-medium">
                        {placeLine([
                          listing.location_suburb,
                          listing.location_city,
                          listing.location_province,
                        ])}
                      </p>
                      <p className="text-xs text-muted-foreground">Listed location</p>
                    </div>
                  </div>
                  {listing.location_address ? (
                    <p className="text-sm text-muted-foreground">{listing.location_address}</p>
                  ) : null}
                </CardContent>
              </Card>
            )}
          </div>

          {detailFacts.length > 0 ? (
            <Card className="surface-card elev-sm lg:col-span-2">
              <CardContent className="space-y-4 p-5">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">More details</p>
                  <h2 className="font-display text-xl font-semibold">Full listing breakdown</h2>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {detailFacts.map((fact) => (
                    <div
                      key={`${fact.label}-${fact.value}`}
                      className="flex items-start justify-between gap-3 rounded-2xl bg-muted/40 px-3 py-2"
                    >
                      <p className="text-sm text-muted-foreground">{fact.label}</p>
                      <p className="text-right text-sm font-medium">{fact.value}</p>
                    </div>
                  ))}
                </div>
                {deliveryInQuickFacts ? null : meetSafely}
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card className="surface-card elev-sm">
            <CardContent className="space-y-4 p-5">
              <h2 className="font-display text-lg font-semibold">Seller</h2>

              {sellerBusiness ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    {sellerBusiness.logoUrl ? (
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border bg-white p-1 dark:bg-warm-900">
                        <Image
                          src={normalizeMediaUrl(sellerBusiness.logoUrl)}
                          alt=""
                          width={56}
                          height={56}
                          className="h-full w-full rounded-lg object-contain"
                        />
                      </div>
                    ) : (
                      <div
                        aria-hidden="true"
                        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-brand-green-800 font-display text-xl font-bold text-brand-gold-300"
                      >
                        {initialsOf(sellerBusiness.name, "B")}
                      </div>
                    )}
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="break-words font-medium">{sellerBusiness.name}</p>
                      <BusinessStickers
                        idLabel="Poster ID reviewed"
                        state={{
                          idReviewed: (trustLevel ?? 0) >= ID_REVIEWED_TRUST_LEVEL,
                          cipcCheckedAt: sellerBusiness.cipcCheckedAt,
                        }}
                      />
                    </div>
                  </div>
                  <Link
                    href={`/mzansi-business/${sellerBusiness.id}#stock`}
                    className="flex h-12 items-center justify-between rounded-xl border px-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {sellerBusiness.seeAllLabel}
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </Link>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  {listing.logo_url ? (
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border bg-white p-1 dark:bg-warm-900">
                      <Image
                        src={normalizeMediaUrl(listing.logo_url)}
                        alt=""
                        width={44}
                        height={44}
                        className="h-full w-full rounded-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-green text-lg font-bold text-white">
                      {sellerInitial}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {seller?.display_name || "Account name unavailable"}
                    </p>
                    <BusinessStickers
                      state={{ idReviewed: (trustLevel ?? 0) >= ID_REVIEWED_TRUST_LEVEL }}
                    />
                  </div>
                </div>
              )}

              {seller?.location_city || seller?.location_province ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <MapPin className="h-4 w-4" />
                  <span>
                    {[seller.location_city, seller.location_province].filter(Boolean).join(", ")}
                  </span>
                </div>
              ) : null}

              <Separator />

              {showContactActions ? (
                <div id="contact" className="scroll-mt-24">
                  <ListingContactActions
                    listingId={listing.id}
                    listingTitle={listing.title}
                    sellerPhone={
                      listing.contact_methods?.includes("call") ? (seller?.phone ?? null) : null
                    }
                    sellerWhatsapp={
                      listing.contact_methods?.includes("whatsapp") ? (seller?.phone ?? null) : null
                    }
                    revealable={revealable}
                  />
                </div>
              ) : seller?.phone === null && seller?.masked_phone_public === null ? (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">Contact seller</p>
                  <p>
                    <a href="/login" className="font-medium text-brand-green hover:underline">
                      Sign in
                    </a>{" "}
                    to reveal contact options for this listing.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">Preview mode</p>
                  <p>Contact buttons will appear publicly after approval.</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="surface-card elev-sm">
            <CardContent className="space-y-3 p-5">
              <div className="flex items-center gap-3">
                <span className="icon-tile bg-muted text-link">
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="font-display text-base font-semibold">Stay safe when you meet</h3>
              </div>
              <p className="text-sm leading-6 text-muted-foreground">
                Meet in a public place, check the item before paying, and never share OTPs or
                upfront deposits with strangers.
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                <Link href="/safety/meeting-checklist" prefetch={false} className="link-arrow">
                  Meeting checklist
                </Link>
                <Link href="/safety/scam-alerts" prefetch={false} className="link-arrow">
                  Scam alerts
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
        <div className="lg:col-span-full">
          {" "}
          {similarListingsSlot !== undefined ? (
            similarListingsSlot
          ) : showSimilarListings ? (
            <SimilarListingsSection similarItems={similarItems} similarSellers={similarSellers} />
          ) : null}
        </div>
      </article>

      {showStickyBar ? (
        <MainActionBar
          action={mainAction}
          actionOrder={listing.action_order}
          who="seller"
          phone={canCall ? sellerPhone : null}
          whatsapp={canWhatsapp ? sellerWhatsappUrl : null}
          revealable={revealable}
          contact={listingContactConfig(listing.id, listing.title)}
          enquiry={
            showContactActions &&
            (listing.contact_methods?.includes("form") ||
              listing.contact_methods?.includes("in_app"))
              ? listingContactConfig(listing.id, listing.title)
              : null
          }
          website={listing.website}
        />
      ) : null}
    </>
  );
}
