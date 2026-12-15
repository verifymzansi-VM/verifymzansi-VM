"use client";

import { VideoViewTracker } from "@/components/ui/video-view-tracker";

import { useCallback, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, Maximize2, Play, RotateCcw, AlertTriangle } from "lucide-react";
import { MediaLightbox } from "@/components/ui/media-lightbox-lazy";
import { cn } from "@/lib/utils";
import { normalizeMediaUrls, normalizeVideoUrl } from "@/lib/utils/media-url";
import { ProfileVideoPlayer } from "@/components/ui/profile-video-player";
import { leaveFullscreen } from "@/lib/utils/fullscreen";
import { useHorizontalSwipeNavigation } from "@/hooks/use-horizontal-swipe-navigation";
import { useTrackContentView } from "@/hooks/use-track-content-view";
import { PostMediaCaption, useMediaPlaying } from "@/components/listings/poster-caption";
import { SideMediaArrows } from "@/components/shared/side-media-arrows";

interface ListingDetailClientProps {
  photos: string[];
  videos: string[];
  title: string;
  listingId: string;
  videoThumbnail?: string | null;
  /** When set, items at index >= photoCount are treated as videos (needed for blob URLs with no extension). */
  photoCount?: number;
  heroAspectClassName?: string;
  heroMediaClassName?: string;
  trackView?: boolean;
  onViewRecorded?: () => void;
  /** The showroom card's price, title and place, shown over the main photo on phones. */
  caption?: { eyebrow: string | null; location: string | null; logoUrl?: string | null };
}

type MediaKind = "photo" | "video";

interface MediaItem {
  kind: MediaKind;
  url: string;
}

function isBlobOrDataUrl(url: string): boolean {
  return url.startsWith("blob:") || url.startsWith("data:");
}

function isRenderableMediaUrl(url: string): boolean {
  return url.trim().length > 0;
}

/** Small thumbnail placeholder for videos in the thumbnail strip */
function VideoThumbnailThumb({ firstPhoto }: { firstPhoto?: string }) {
  const useUnoptimizedImage = firstPhoto ? isBlobOrDataUrl(firstPhoto) : false;

  return firstPhoto ? (
    <div className="relative w-full h-full">
      <Image
        src={firstPhoto}
        alt="Video thumbnail"
        width={80}
        height={80}
        className="w-full h-full bg-black object-contain"
        unoptimized={useUnoptimizedImage ? true : undefined}
      />
      <div className="absolute inset-0 flex items-center justify-center bg-black/30">
        <Play className="h-4 w-4 text-white fill-white" />
      </div>
    </div>
  ) : (
    <div className="w-full h-full bg-gradient-to-br from-warm-200 to-warm-300 dark:from-warm-700 dark:to-warm-800 flex items-center justify-center">
      <Play className="h-5 w-5 text-muted-foreground" />
    </div>
  );
}

export function ListingDetailClient({
  photos,
  videos,
  title,
  listingId,
  videoThumbnail,
  photoCount,
  heroAspectClassName = "aspect-video",
  heroMediaClassName,
  trackView = true,
  onViewRecorded,
  caption,
}: ListingDetailClientProps) {
  useTrackContentView(listingId, "listing", trackView, onViewRecorded);
  const normalizedPhotos = normalizeMediaUrls(photos).filter(Boolean);
  const normalizedVideos = videos.map(normalizeVideoUrl).filter(Boolean);
  const orderedMedia = useMemo(() => {
    const sourceOrderedMedia: MediaItem[] =
      photoCount != null
        ? [...normalizedPhotos, ...normalizedVideos].map((url, index) => ({
            url,
            kind: index < photoCount ? "photo" : "video",
          }))
        : [
            ...normalizedPhotos.map((url) => ({ url, kind: "photo" as const })),
            ...normalizedVideos.map((url) => ({ url, kind: "video" as const })),
          ];
    return [
      ...sourceOrderedMedia.filter((item) => item.kind === "video"),
      ...sourceOrderedMedia.filter((item) => item.kind === "photo"),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos, videos, photoCount]);
  const [activeIndex, setActiveIndex] = useState(0);

  /* ---- video controls state ---- */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Full screen shows this whole frame, arrows included, not the video alone.
  const mediaFrameRef = useRef<HTMLDivElement>(null);
  const [videoError, setVideoError] = useState(false);
  const [videoRetries, setVideoRetries] = useState(0);

  /* ---- lightbox state ---- */
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxStart, setLightboxStart] = useState(0);
  const wasPlayingRef = useRef(false);

  const openLightbox = useCallback((idx: number) => {
    leaveFullscreen();
    const v = videoRef.current;
    wasPlayingRef.current = v ? !v.paused : false;
    setLightboxStart(idx);
    setLightboxOpen(true);
    v?.pause();
  }, []);

  const closeLightbox = useCallback(() => {
    setLightboxOpen(false);
    if (orderedMedia[activeIndex]?.kind === "video" && videoRef.current && wasPlayingRef.current) {
      videoRef.current.play().catch(() => {});
    }
  }, [activeIndex, orderedMedia]);

  const handleVideoRetry = useCallback(() => {
    setVideoError(false);
    setVideoRetries((c) => c + 1);
  }, []);

  // Use videoThumbnail if available, then fall back to first photo
  const firstPhotoUrl =
    (videoThumbnail ? normalizeMediaUrls([videoThumbnail])[0] : undefined) ||
    normalizedPhotos[0] ||
    undefined;
  const activeMedia = orderedMedia[activeIndex];
  const activeUrl = activeMedia?.url || "";
  const hasActiveUrl = isRenderableMediaUrl(activeUrl);
  const isVideo = activeMedia?.kind === "video";
  const shouldUseUnoptimizedImage = isBlobOrDataUrl(activeUrl);
  const canPrevious = activeIndex > 0;
  const canNext = activeIndex < orderedMedia.length - 1;
  const media = useMediaPlaying(`${activeIndex}:${activeUrl}:${videoRetries}`);

  const goTo = useCallback(
    (index: number) => {
      if (index >= 0 && index < orderedMedia.length) {
        setVideoError(false);
        setActiveIndex(index);
      }
    },
    [orderedMedia.length]
  );

  const swipeHandlers = useHorizontalSwipeNavigation({
    canPrevious,
    canNext,
    onPrevious: () => goTo(activeIndex - 1),
    onNext: () => goTo(activeIndex + 1),
  });

  if (orderedMedia.length === 0) {
    return (
      <div className="aspect-video rounded-xl bg-muted flex items-center justify-center">
        <p className="text-muted-foreground">No images</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* ── Main Image / Video ──────────────────────────── */}
      <SideMediaArrows
        onPrevious={() => goTo(activeIndex - 1)}
        onNext={() => goTo(activeIndex + 1)}
        canPrevious={activeIndex > 0}
        canNext={activeIndex < orderedMedia.length - 1}
        hidden={orderedMedia.length < 2}
      >
        <div
          className="relative group overflow-hidden rounded-xl bg-muted touch-pan-y"
          {...swipeHandlers}
          {...media.handlers}
        >
          <div
            ref={mediaFrameRef}
            className={`${heroAspectClassName} relative [&:fullscreen]:bg-black`}
          >
            {!hasActiveUrl ? (
              <div className="w-full h-full flex items-center justify-center bg-muted text-muted-foreground text-sm">
                Media could not load
              </div>
            ) : isVideo && videoError ? (
              /* ---- Video error state with retry ---- */
              <div className="w-full h-full flex flex-col items-center justify-center bg-black gap-2">
                {firstPhotoUrl && (
                  <Image
                    src={firstPhotoUrl}
                    alt="Video thumbnail"
                    fill
                    className="bg-black object-contain opacity-40"
                    sizes="(max-width: 640px) 320px, 330px"
                  />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40 backdrop-blur-sm">
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                  <span className="text-xs font-medium text-white/90">Video failed to load</span>
                  <button
                    type="button"
                    onClick={handleVideoRetry}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-white/20 backdrop-blur-sm text-white shadow-lg transition-transform hover:scale-110"
                    aria-label="Retry"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : isVideo ? (
              /* ---- Autoplay video with custom controls ---- */
              <>
                <VideoViewTracker
                  targetId={listingId}
                  targetType="listing"
                  enabled={trackView}
                  onRecorded={onViewRecorded}
                >
                  <ProfileVideoPlayer
                    ref={videoRef}
                    key={`${activeUrl}-${videoRetries}`}
                    src={activeUrl}
                    poster={firstPhotoUrl}
                    prioritizePoster={activeIndex === 0}
                    posterSizes="(max-width: 640px) 320px, 330px"
                    autoPlayOnMobile={false}
                    title={title}
                    onError={() => setVideoError(true)}
                    mediaFit="contain"
                    videoClassName={heroMediaClassName ?? "rounded-xl bg-black object-contain"}
                    skipSeconds={10}
                    fullscreenTargetRef={mediaFrameRef}
                  />
                </VideoViewTracker>
              </>
            ) : (
              /* ---- Photo with click-to-lightbox ---- */
              <button
                type="button"
                className="relative w-full h-full cursor-zoom-in"
                onClick={() => openLightbox(activeIndex)}
                aria-label={`View ${title} photo fullscreen`}
              >
                <Image
                  src={activeUrl}
                  alt={`${title} - ${activeMedia?.kind ?? "photo"} ${activeIndex + 1}`}
                  fill
                  className={cn(
                    heroMediaClassName ??
                      "bg-black object-contain transition-transform duration-500"
                  )}
                  sizes="(max-width: 1024px) 100vw, 66vw"
                  priority={activeIndex === 0}
                  unoptimized={shouldUseUnoptimizedImage ? true : undefined}
                />
                {/* Expand affordance */}
                <div className="absolute bottom-3 left-3 z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity">
                  <Maximize2 className="h-4 w-4" />
                </div>
              </button>
            )}

            {/* Navigation arrows */}
            {orderedMedia.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => goTo(activeIndex - 1)}
                  disabled={activeIndex === 0}
                  className="absolute left-2 top-1/2 z-10 hidden h-11 w-11 lg:inline-flex [:fullscreen_&]:inline-flex -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:pointer-events-none disabled:opacity-0"
                  aria-label="Previous image"
                  data-carousel-control="true"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => goTo(activeIndex + 1)}
                  disabled={activeIndex === orderedMedia.length - 1}
                  className="absolute right-2 top-1/2 z-10 hidden h-11 w-11 lg:inline-flex [:fullscreen_&]:inline-flex -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:pointer-events-none disabled:opacity-0"
                  aria-label="Next image"
                  data-carousel-control="true"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}

            {caption && hasActiveUrl ? (
              <PostMediaCaption
                eyebrow={caption.eyebrow}
                title={title}
                location={caption.location}
                logoUrl={caption.logoUrl}
                overVideo={isVideo && !videoError}
                playing={media.playing}
              />
            ) : null}

            {/* Image counter */}
            {orderedMedia.length > 1 && (
              <div className="absolute left-3 top-3 bg-black/50 text-white text-xs font-medium px-2.5 py-1 rounded-full">
                {activeIndex + 1} / {orderedMedia.length}
              </div>
            )}
          </div>
        </div>
      </SideMediaArrows>

      {/* ── Thumbnail Strip ─────────────────────────────── */}
      {orderedMedia.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
          {orderedMedia.map((item, i) => {
            const isVid = item.kind === "video";
            return (
              <button
                key={i}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`View ${item.kind} ${i + 1} of ${orderedMedia.length}`}
                aria-current={i === activeIndex ? "true" : undefined}
                className={cn(
                  "relative flex-shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden border-2 transition-all duration-200",
                  i === activeIndex
                    ? "border-brand-green ring-2 ring-brand-green/20 shadow-md"
                    : "border-transparent hover:border-brand-green/40 opacity-60 hover:opacity-100"
                )}
              >
                {isVid ? (
                  <VideoThumbnailThumb firstPhoto={firstPhotoUrl} />
                ) : (
                  <Image
                    src={item.url}
                    alt={`Thumbnail ${i + 1}`}
                    fill
                    className="bg-black object-contain"
                    sizes="80px"
                    unoptimized={isBlobOrDataUrl(item.url) ? true : undefined}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* ── Media Lightbox ──────────────────────────────── */}
      <VideoViewTracker
        targetId={listingId}
        targetType="listing"
        surface="lightbox"
        enabled={trackView}
        onRecorded={onViewRecorded}
      >
        <MediaLightbox
          items={orderedMedia.map((m) => ({
            url: m.url,
            kind: m.kind,
            poster: m.kind === "video" ? firstPhotoUrl : undefined,
          }))}
          startIndex={lightboxStart}
          isOpen={lightboxOpen}
          onClose={closeLightbox}
        />
      </VideoViewTracker>
    </div>
  );
}
