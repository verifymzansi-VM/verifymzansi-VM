"use client";

import { VideoViewTracker } from "@/components/ui/video-view-tracker";

import { memo } from "react";
import Link from "next/link";
import Image from "next/image";
import { MapPin } from "lucide-react";
import { Card } from "@/components/ui/card";
import { getListingCardStatus } from "@/components/listings/listing-card-status";
import { VideoCardPlayer, isVideoUrl } from "@/components/ui/video-card-player";
import { VideoDurationBadge } from "@/components/ui/video-duration-badge";
import { ContentLikeButton } from "@/components/listings/content-like-button";
import { normalizeMediaUrl } from "@/lib/utils/media-url";
import { cn } from "@/lib/utils";
import { describeListingPrice } from "@/lib/presentation/listing-price";
import { getFocalPositionClassName } from "@/lib/utils/media-position-classes";
import type { TrustLevel } from "@/types/enums";

const CARD_ASPECT_RATIO = 9 / 16;

interface ListingCardListProps {
  id: string;
  title: string;
  price: number;
  /** "amount" | "free" | "on_request" when the backend sends it; "free" shows "Free". */
  priceMode?: string | null;
  negotiable?: boolean;
  imageUrl?: string;
  posterUrl?: string;
  /** Photo or video, from the post's own media; without it the file name decides. */
  isVideo?: boolean;
  province: string;
  city: string;
  category: string;
  attributes?: Record<string, unknown>;
  condition?: string;
  createdAt: string;
  ownerTrustLevel?: TrustLevel;
  ownerName?: string;
  viewCount?: number;
  likeCount?: number;
  viewerHasLiked?: boolean;
  /** @deprecated Ignored: paid add-ons were removed (item 37). Kept so existing callers compile. */
  boosted?: boolean;
  featured?: boolean;
  urgent?: boolean;
  logoUrl?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  videoDuration?: number | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
}

export const ListingCardList = memo(function ListingCardList({
  id,
  title,
  price,
  priceMode,
  category,
  imageUrl,
  posterUrl,
  isVideo: isVideoMedia,
  province,
  city,
  createdAt,
  ownerTrustLevel = 0,
  viewCount: _viewCount,
  likeCount = 0,
  logoUrl,
  focalX,
  focalY,
  videoDuration,
  mediaWidth: _mediaWidth,
  mediaHeight: _mediaHeight,
  viewerHasLiked = false,
}: ListingCardListProps) {
  const isVideo = isVideoMedia ?? isVideoUrl(imageUrl);
  const normalizedImageUrl = imageUrl ? normalizeMediaUrl(imageUrl) : undefined;
  const normalizedLogoUrl = logoUrl ? normalizeMediaUrl(logoUrl) : undefined;
  const status = getListingCardStatus({ createdAt });
  // Same words and format as the post page; quiet when there is no amount and it is not free.
  const describedPrice = describeListingPrice({
    category,
    price_cents: price,
    price_mode: priceMode,
  });
  const priceText = describedPrice.kind === "none" ? null : describedPrice.label;
  const frameAspectRatio = CARD_ASPECT_RATIO;

  return (
    <div className="group relative">
      <ContentLikeButton
        targetId={id}
        targetType="listing"
        initialLikeCount={likeCount}
        initialLiked={viewerHasLiked}
        className="absolute bottom-3 right-3"
      />
      <Link
        href={`/listing/${id}`}
        prefetch={false}
        className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Card
          className="overflow-visible rounded-xl border-transparent bg-transparent shadow-none transition-all duration-300 hover:-translate-y-0.5 hover:border-transparent hover:bg-transparent hover:shadow-none"
          trustLevel={ownerTrustLevel}
        >
          <div className="flex min-h-[140px]">
            <div className="relative w-36 shrink-0 overflow-hidden rounded-xl bg-slate-900 sm:w-40">
              {normalizedImageUrl ? (
                isVideo ? (
                  <VideoViewTracker targetId={id} targetType="listing">
                    <VideoCardPlayer
                      src={normalizedImageUrl}
                      isVideo
                      posterUrl={posterUrl}
                      alt={title}
                      sizes="160px"
                      mode="ambient"
                      showPlaybackControl
                      fitStrategy="contain"
                      containerAspectRatio={frameAspectRatio}
                      muteControlVisibility="auto"
                      hoverScale={false}
                      focalX={focalX}
                      focalY={focalY}
                    />
                  </VideoViewTracker>
                ) : (
                  <Image
                    src={normalizedImageUrl}
                    alt={title}
                    fill
                    className={cn(
                      "bg-slate-900 object-contain focal-position-object transition-transform duration-700 group-hover:scale-[1.04]",
                      getFocalPositionClassName(focalX, focalY)
                    )}
                    sizes="160px"
                  />
                )
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-warm-300 via-warm-200 to-warm-100 dark:from-warm-800 dark:via-warm-700 dark:to-warm-900" />
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-black/10" />
              {isVideo ? <VideoDurationBadge seconds={videoDuration} /> : null}
            </div>

            <div className="flex flex-1 flex-col justify-end gap-1.5 p-3 pr-16 sm:p-3.5 sm:pr-[4.5rem]">
              {status ? (
                <div>
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-sm",
                      status.className
                    )}
                  >
                    {status.label}
                  </span>
                </div>
              ) : null}

              {priceText ? (
                <p className="font-display text-sm font-bold tracking-[0.01em] text-foreground">
                  {priceText}
                </p>
              ) : null}

              <h3 className="font-display text-sm font-semibold leading-tight line-clamp-2 group-hover:text-brand-green transition-colors">
                {title}
              </h3>

              <div className="flex items-center gap-2">
                {normalizedLogoUrl ? (
                  <div className="h-5 w-5 shrink-0 overflow-hidden rounded-full ring-1 ring-border">
                    <Image
                      src={normalizedLogoUrl}
                      alt={`${title} logo`}
                      width={20}
                      height={20}
                      className="h-full w-full object-contain"
                    />
                  </div>
                ) : null}
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <MapPin className="h-3 w-3 flex-shrink-0" />
                  <span className="truncate">
                    {city}, {province}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </Card>
      </Link>
    </div>
  );
});
