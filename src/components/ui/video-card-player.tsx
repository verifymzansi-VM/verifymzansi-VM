"use client";

import { PostVideo } from "@/components/ui/post-video";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import Image from "next/image";
import { Play, Pause, AlertTriangle, Loader2 } from "lucide-react";
import { VideoSoundButton } from "@/components/ui/video-sound-button";
import { cn } from "@/lib/utils";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { useVideoSource, useVideoSourceHydrated } from "@/hooks/use-video-source";
import { isLightCopyUrl } from "@/lib/media/video-copies";
import { getFocalPositionStyle, getProgressWidthStyle } from "@/lib/utils/media-position-classes";
import { useHoverCapability } from "@/hooks/use-hover-capability";
import { useVideoVisibility } from "@/hooks/use-video-visibility";
import { useVideoHover } from "@/hooks/use-video-hover";
import { useVideoFeed } from "@/hooks/use-video-feed";
import { useVideoPlaying } from "@/hooks/use-video-playing";
import { attachVideoResilience } from "@/lib/media/video-element";
import { useGlobalMute } from "@/hooks/use-global-mute";
import { useVideoAutoplayStore } from "@/stores/video-autoplay-store";
import { prefersNoVideoAutoplay } from "@/hooks/use-data-saver";

const DEFAULT_MEDIA_FIT = "object-cover";
const DEFAULT_CONTAINER_ASPECT_RATIO = 9 / 16;
const SMART_FIT_CROP_THRESHOLD = 0.2;

export type MediaFitStrategy = "cover" | "smart" | "contain";
export type MuteControlVisibility = "auto" | "always" | "hidden";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/** Check if a URL points to a video file by extension. */
export function isVideoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  // The query and fragment (such as the '#light' mark) are not part of the name.
  return (
    url
      .split(/[?#]/)[0]!
      .toLowerCase()
      .match(/\.(mp4|webm|ogg|mov)$/) != null
  );
}

function getCropRatio(mediaAspectRatio: number, containerAspectRatio: number) {
  if (!mediaAspectRatio || !containerAspectRatio) return 0;

  if (mediaAspectRatio > containerAspectRatio) {
    return 1 - containerAspectRatio / mediaAspectRatio;
  }

  return 1 - mediaAspectRatio / containerAspectRatio;
}

function shouldUseSmartFit(
  fitStrategy: MediaFitStrategy,
  mediaAspectRatio: number | null,
  containerAspectRatio: number
) {
  if (fitStrategy === "contain") return true;
  if (fitStrategy !== "smart" || !mediaAspectRatio) return false;
  return getCropRatio(mediaAspectRatio, containerAspectRatio) > SMART_FIT_CROP_THRESHOLD;
}

function getInitialMediaAspectRatio(
  mediaWidth?: number | null,
  mediaHeight?: number | null
): number | null {
  if (!mediaWidth || !mediaHeight || mediaWidth <= 0 || mediaHeight <= 0) {
    return null;
  }

  return mediaWidth / mediaHeight;
}

function getForegroundMediaClassName(
  baseFitClassName: string,
  usesSmartFit: boolean,
  mediaClassName?: string
) {
  return cn(
    usesSmartFit ? "object-contain" : baseFitClassName,
    usesSmartFit && "shadow-[0_0_24px_rgba(15,23,42,0.22)]",
    mediaClassName
  );
}

function getAnimatedMediaClassName(
  baseFitClassName: string,
  usesSmartFit: boolean,
  hoverScale: boolean,
  mediaClassName?: string
) {
  return cn(
    getForegroundMediaClassName(baseFitClassName, usesSmartFit, mediaClassName),
    hoverScale && !usesSmartFit
      ? "transition-transform duration-500 group-hover:scale-110"
      : "transition-transform duration-500"
  );
}

function SmartFitBackdrop({ src }: { src?: string }) {
  const useUnoptimized = src ? src.startsWith("blob:") || src.startsWith("data:") : false;

  if (!src) {
    return (
      <>
        <div className="absolute inset-0 bg-gradient-to-br from-warm-200 via-warm-100 to-warm-300 dark:from-warm-800 dark:via-warm-900 dark:to-warm-950" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="h-12 w-12 rounded-full bg-muted skeleton-shimmer" />
        </div>
      </>
    );
  }

  return (
    <>
      {/*
        The blurred duplicate behind smart-fit media is purely decorative, so it
        must never compete with the foreground LCP image or preload at full size.
        On mobile-sized viewports blur is skipped so small screens composite
        cheaply. Reduced-motion users also skip the blur entirely.
      */}
      <Image
        src={src}
        alt=""
        aria-hidden="true"
        fill
        className="absolute inset-0 scale-110 object-cover blur-none saturate-100 brightness-95 md:blur-2xl md:brightness-90 md:saturate-150 md:dark:brightness-110 md:motion-reduce:blur-none md:motion-reduce:saturate-100"
        sizes="128px"
        loading="lazy"
        fetchPriority="low"
        unoptimized={useUnoptimized ? true : undefined}
      />
      <div className="absolute inset-0 bg-black/10" />
    </>
  );
}

const IMAGE_RETRY_DELAY_MS = 1000;

/**
 * A card picture that is asked for once more, after a short pause, before the
 * caller's onError shows the stand-in: a passing server error would otherwise
 * keep the stand-in until a refresh. Error responses are never cached, so
 * mounting the image again fetches it again. One retry only, so no loop.
 */
export function RetryOnceImage({ alt, onError, ...props }: ComponentProps<typeof Image>) {
  const [attempt, setAttempt] = useState<"first" | "waiting" | "retry">("first");
  // A new picture gets its own retry (React's "adjust state when a prop
  // changes" pattern: compare during render, no effect).
  const [attemptSrc, setAttemptSrc] = useState(props.src);
  if (attemptSrc !== props.src) {
    setAttemptSrc(props.src);
    setAttempt("first");
  }

  useEffect(() => {
    if (attempt !== "waiting") return;
    const timer = setTimeout(() => setAttempt("retry"), IMAGE_RETRY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [attempt]);

  if (attempt === "waiting") return null;

  return (
    <Image
      {...props}
      fetchPriority={props.fetchPriority ?? (props.priority ? "high" : undefined)}
      alt={alt}
      onError={(event) => {
        if (attempt === "first") setAttempt("waiting");
        else onError?.(event);
      }}
    />
  );
}

function SmartFitStaticBackdrop() {
  return (
    <div
      className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800"
      aria-hidden="true"
    />
  );
}

/**
 * True when the file that failed is a light copy: it switches to HD by itself
 * (useVideoSource). Read from the element, because the player may already have
 * rendered with the HD address when this error arrives.
 */
function isMissingLightCopy(el: HTMLVideoElement) {
  return isLightCopyUrl(el.currentSrc || el.src);
}

/** Runs `onEnded`; a card that stays in place plays its video again. */
function handleVideoEnd(el: HTMLVideoElement, onEnded?: () => boolean | void) {
  if (onEnded?.() !== false) return;
  el.currentTime = 0;
  void el.play().catch(() => {
    // The browser refused: the play button is showing again.
  });
}

/** True while a playing video waits for data (after a short delay), so a slow
 * connection never looks like a dead play button. Also nudges a stalled video. */
function useVideoBuffering(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  videoSrc: string | undefined
) {
  const [buffering, setBuffering] = useState(false);
  const hasVideo = Boolean(videoSrc);
  useEffect(() => {
    const el = videoRef.current;
    return el ? attachVideoResilience(el, setBuffering) : undefined;
  }, [videoRef, hasVideo]);
  return buffering;
}

function BufferingSpinner() {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[11] flex items-center justify-center"
      data-testid="video-buffering"
      aria-hidden="true"
    >
      <Loader2 className="h-9 w-9 animate-spin text-white drop-shadow-md" />
    </div>
  );
}

function MuteButton({
  videoRef,
  showMuteControl,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  showMuteControl: boolean;
}) {
  const { isMuted, toggleMute } = useGlobalMute(videoRef);

  if (!showMuteControl) return null;

  // The same sound button as every other player, at the top centre of the video.
  return <VideoSoundButton muted={isMuted} onToggle={toggleMute} className="z-[14]" />;
}

/* ------------------------------------------------------------------ */
/*  Props                                                              */
/* ------------------------------------------------------------------ */

export interface VideoCardPlayerProps {
  /** Raw media URL (may be video or image — detected automatically) */
  src: string | null | undefined;
  /** Explicitly treat media as video when URL has no extension (e.g. blob previews). */
  isVideo?: boolean;
  /** Optional poster image shown before the video is ready */
  posterUrl?: string | null;
  /** Alt text for the poster image */
  alt?: string;
  /** Image sizing hint for Next.js Image component */
  sizes?: string;
  /** Extra class on the outer wrapper */
  className?: string;
  /** Class on the <video> / image transition (e.g. `group-hover:scale-110`) */
  mediaClassName?: string;
  /** Whether to show the hover‑scale effect */
  hoverScale?: boolean;
  /** Object-fit classes for poster/image/video media */
  mediaFitClassName?: string;
  /** Presentation mode for cards versus interactive previews.
   *  - `"ambient"`: auto-plays muted when visible in viewport
   *  - `"hover"`: lazy-loads on viewport visibility, plays on mouse hover
   *  - `"interactive"`: click-to-play with fullscreen + mute controls
   */
  mode?: "interactive" | "ambient" | "hover";
  /** Marks the fallback image as priority */
  priority?: boolean;
  /** Fit strategy for media in constrained frames. */
  fitStrategy?: MediaFitStrategy;
  /** Aspect ratio of the media frame when using smart fit. */
  containerAspectRatio?: number;
  /** Source media width in pixels when known ahead of image/video load. */
  mediaWidth?: number | null;
  /** Source media height in pixels when known ahead of image/video load. */
  mediaHeight?: number | null;
  /** Controls whether the mute toggle should stay visible. */
  muteControlVisibility?: MuteControlVisibility;
  /** Shows a persistent play/pause toggle for ambient video previews. */
  showPlaybackControl?: boolean;
  /** Keeps ambient videos poster-only until the user explicitly starts playback. */
  deferVideoLoadUntilPlay?: boolean;
  /** Notifies callers when the ambient playback control changes state. */
  onPlaybackStateChange?: (isPlaying: boolean) => void;
  /**
   * Links this card to the shared autoplay intent: pressing play/pause
   * on the card updates the shared preference (like the mute button), and while
   * the preference is "play" the card starts playback automatically when focused.
   */
  stickyAutoplay?: boolean;
  /**
   * Called when the video reaches the end; without it the video loops. Return
   * false when the card stays in place, and the video plays again from the start.
   */
  onEnded?: () => boolean | void;
  /** Horizontal focal point (0–1, left to right). */
  focalX?: number | null;
  /** Vertical focal point (0–1, top to bottom). */
  focalY?: number | null;
  /** False once a touch-feed card is no longer in focus within its rail; a running preview stops. */
  feedPlaybackActive?: boolean;
  /** Prevent native browser dragging on image/video surfaces so parent carousels can own the gesture. */
  disableNativeDrag?: boolean;
  /** Optional shared media fallback when image/video loading fails. */
  fallback?: ReactNode;
}

function MediaFallback({ fallback, className }: { fallback?: ReactNode; className?: string }) {
  if (fallback) {
    return (
      <div
        className={cn(
          "absolute inset-0 z-[2] flex items-center justify-center overflow-hidden",
          className
        )}
        data-testid="media-fallback"
      >
        {fallback}
      </div>
    );
  }

  return (
    <div
      className={cn("absolute inset-0 z-[2] skeleton-shimmer", className)}
      data-testid="media-fallback"
    />
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function VideoCardPlayer({
  src,
  isVideo,
  posterUrl,
  alt = "Media",
  sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw",
  className,
  mediaClassName,
  hoverScale = true,
  mediaFitClassName = DEFAULT_MEDIA_FIT,
  mode = "interactive",
  priority = false,
  fitStrategy = "contain",
  containerAspectRatio = DEFAULT_CONTAINER_ASPECT_RATIO,
  mediaWidth,
  mediaHeight,
  muteControlVisibility = "auto",
  showPlaybackControl = false,
  deferVideoLoadUntilPlay = false,
  onPlaybackStateChange,
  stickyAutoplay = false,
  onEnded,
  focalX,
  focalY,
  feedPlaybackActive = true,
  disableNativeDrag = false,
  fallback,
}: VideoCardPlayerProps) {
  const isVideoMedia = isVideo ?? isVideoUrl(src);
  // Videos: the light copy on slow mobile data, HD otherwise (useVideoSource).
  const playback = useVideoSource(isVideoMedia && src ? src : undefined);
  const playbackReady = useVideoSourceHydrated();
  // A video plays straight from the media host (edge-cached, Range requests),
  // even when its key has no extension; a picture goes through the media proxy.
  const normalize = isVideoMedia ? normalizeVideoUrl : normalizeMediaUrl;
  const canonicalSrc = src ? normalize(src) : undefined;
  const resolvedVideoSrc = playback.hd || !playback.src ? canonicalSrc : playback.src;
  const normalizedSrc = isVideoMedia
    ? playback.canChoose && !playbackReady
      ? undefined
      : resolvedVideoSrc
    : canonicalSrc;
  const normalizedPoster = posterUrl ? normalizeMediaUrl(posterUrl) : undefined;
  const canHover = useHoverCapability();
  const effectiveMode = mode === "hover" && !canHover ? "ambient" : mode;
  // Exclude effectiveMode and HD/light variant swaps (`normalizedSrc`) from the key
  // so neither hydration flips nor quality toggles unmount the <video> element.
  const mediaKey = `${canonicalSrc ?? "none"}|${normalizedPoster ?? "none"}|${isVideoMedia && showPlaybackControl ? "controls" : "no-controls"}`;

  // Image cards do not need playback subscriptions, video state or visibility
  // effects. Keep their server-rendered media while hydrating only image logic.
  if (!isVideoMedia) {
    return (
      <ImageCardPlayer
        key={`${normalizedSrc ?? "none"}|${normalizedPoster ?? "none"}`}
        normalizedSrc={normalizedSrc}
        normalizedPoster={normalizedPoster}
        alt={alt}
        sizes={sizes}
        className={className}
        mediaClassName={mediaClassName}
        hoverScale={hoverScale}
        mediaFitClassName={mediaFitClassName}
        priority={priority}
        canHover={canHover}
        fitStrategy={fitStrategy}
        containerAspectRatio={containerAspectRatio}
        mediaWidth={mediaWidth}
        mediaHeight={mediaHeight}
        focalX={focalX}
        focalY={focalY}
        disableNativeDrag={disableNativeDrag}
        fallback={fallback}
      />
    );
  }

  if (effectiveMode === "hover" && isVideoMedia) {
    return (
      <HoverVideoPlayer
        key={mediaKey}
        normalizedSrc={normalizedSrc}
        normalizedPoster={normalizedPoster}
        alt={alt}
        sizes={sizes}
        className={className}
        mediaClassName={mediaClassName}
        hoverScale={hoverScale}
        mediaFitClassName={mediaFitClassName}
        priority={priority}
        fitStrategy={fitStrategy}
        containerAspectRatio={containerAspectRatio}
        mediaWidth={mediaWidth}
        mediaHeight={mediaHeight}
        muteControlVisibility={muteControlVisibility}
        focalX={focalX}
        focalY={focalY}
        disableNativeDrag={disableNativeDrag}
        fallback={fallback}
      />
    );
  }

  // Touch-device feed mode: a tap opens the post; a round play button plays
  // the video inline, and after that the focused card plays by itself. Applies when a hover card falls back to ambient on touch devices, or when
  // ambient mode is used directly on a touch device with a video.
  // Excludes showroom/carousel players that have explicit playback controls.
  const isTouchFeed =
    isVideoMedia &&
    !canHover &&
    !showPlaybackControl &&
    (effectiveMode === "ambient" || mode === "hover");

  if (isTouchFeed) {
    return (
      <FeedVideoPlayer
        key={mediaKey}
        normalizedSrc={normalizedSrc}
        normalizedPoster={normalizedPoster}
        alt={alt}
        sizes={sizes}
        className={className}
        mediaClassName={mediaClassName}
        hoverScale={hoverScale}
        mediaFitClassName={mediaFitClassName}
        priority={priority}
        fitStrategy={fitStrategy}
        containerAspectRatio={containerAspectRatio}
        mediaWidth={mediaWidth}
        mediaHeight={mediaHeight}
        muteControlVisibility={muteControlVisibility}
        focalX={focalX}
        focalY={focalY}
        onEnded={onEnded}
        feedPlaybackActive={feedPlaybackActive}
        disableNativeDrag={disableNativeDrag}
        fallback={fallback}
      />
    );
  }

  return (
    <VideoCardPlayerInner
      key={mediaKey}
      isVideo={isVideoMedia}
      normalizedSrc={normalizedSrc}
      normalizedPoster={normalizedPoster}
      alt={alt}
      sizes={sizes}
      className={className}
      mediaClassName={mediaClassName}
      hoverScale={hoverScale}
      mediaFitClassName={mediaFitClassName}
      mode={effectiveMode === "hover" ? "ambient" : effectiveMode}
      priority={priority}
      canHover={canHover}
      fitStrategy={fitStrategy}
      containerAspectRatio={containerAspectRatio}
      mediaWidth={mediaWidth}
      mediaHeight={mediaHeight}
      muteControlVisibility={muteControlVisibility}
      showPlaybackControl={showPlaybackControl}
      deferVideoLoadUntilPlay={deferVideoLoadUntilPlay}
      onPlaybackStateChange={onPlaybackStateChange}
      stickyAutoplay={stickyAutoplay}
      onEnded={onEnded}
      focalX={focalX}
      focalY={focalY}
      disableNativeDrag={disableNativeDrag}
      fallback={fallback}
    />
  );
}

function ImageCardPlayer({
  normalizedSrc,
  normalizedPoster,
  alt,
  sizes,
  className,
  mediaClassName,
  hoverScale,
  mediaFitClassName,
  priority,
  canHover,
  fitStrategy,
  containerAspectRatio,
  mediaWidth,
  mediaHeight,
  focalX,
  focalY,
  disableNativeDrag,
  fallback,
}: Pick<
  VideoCardPlayerInnerProps,
  | "normalizedSrc"
  | "normalizedPoster"
  | "alt"
  | "sizes"
  | "className"
  | "mediaClassName"
  | "hoverScale"
  | "mediaFitClassName"
  | "priority"
  | "canHover"
  | "fitStrategy"
  | "containerAspectRatio"
  | "mediaWidth"
  | "mediaHeight"
  | "focalX"
  | "focalY"
  | "disableNativeDrag"
  | "fallback"
>) {
  const [hasError, setHasError] = useState(false);
  const [measuredAspectRatio, setMeasuredAspectRatio] = useState<number | null>(null);
  const mediaAspectRatio =
    measuredAspectRatio ?? getInitialMediaAspectRatio(mediaWidth, mediaHeight);
  const usesSmartFit = shouldUseSmartFit(fitStrategy, mediaAspectRatio, containerAspectRatio);

  if (!normalizedSrc || hasError) return <MediaFallback fallback={fallback} />;

  const image = (
    <RetryOnceImage
      src={normalizedSrc}
      alt={alt}
      fill
      className={
        usesSmartFit
          ? getForegroundMediaClassName(mediaFitClassName, true, mediaClassName)
          : cn(
              getAnimatedMediaClassName(mediaFitClassName, false, hoverScale, mediaClassName),
              "focal-position-object"
            )
      }
      style={usesSmartFit ? undefined : getFocalPositionStyle(focalX, focalY)}
      sizes={sizes}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      onLoad={(event) => {
        const image = event.currentTarget;
        if (image.naturalWidth > 0 && image.naturalHeight > 0) {
          setMeasuredAspectRatio(image.naturalWidth / image.naturalHeight);
        }
      }}
      onError={() => setHasError(true)}
      data-media-fit={usesSmartFit ? "smart" : "cover"}
      unoptimized={normalizedSrc.startsWith("blob:") || normalizedSrc.startsWith("data:")}
      draggable={disableNativeDrag ? false : undefined}
      onDragStart={disableNativeDrag ? (event) => event.preventDefault() : undefined}
    />
  );

  if (!usesSmartFit) return image;

  return (
    <div className={cn("relative h-full w-full", className)} data-media-fit="smart">
      {canHover ? (
        <SmartFitBackdrop src={normalizedPoster || normalizedSrc} />
      ) : (
        <SmartFitStaticBackdrop />
      )}
      {image}
    </div>
  );
}

function getInitialAmbientPlaybackPaused(
  mode: "interactive" | "ambient",
  showPlaybackControl: boolean,
  deferVideoLoadUntilPlay: boolean
) {
  if (mode === "ambient" && showPlaybackControl && deferVideoLoadUntilPlay) {
    return true;
  }

  if (mode !== "ambient" || !showPlaybackControl || typeof window === "undefined") {
    return false;
  }

  // Reduced motion, Save-Data or reduced data: start paused so playback is
  // always user-initiated.
  return prefersNoVideoAutoplay();
}

interface VideoCardPlayerInnerProps {
  isVideo: boolean;
  normalizedSrc?: string;
  normalizedPoster?: string;
  alt: string;
  sizes: string;
  className?: string;
  mediaClassName?: string;
  hoverScale: boolean;
  mediaFitClassName: string;
  mode: "interactive" | "ambient";
  priority: boolean;
  canHover: boolean;
  fitStrategy: MediaFitStrategy;
  containerAspectRatio: number;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  muteControlVisibility: MuteControlVisibility;
  showPlaybackControl: boolean;
  deferVideoLoadUntilPlay: boolean;
  onPlaybackStateChange?: (isPlaying: boolean) => void;
  stickyAutoplay: boolean;
  onEnded?: () => boolean | void;
  focalX?: number | null;
  focalY?: number | null;
  disableNativeDrag: boolean;
  fallback?: ReactNode;
}

function VideoCardPlayerInner({
  isVideo,
  normalizedSrc,
  normalizedPoster,
  alt,
  sizes,
  className,
  mediaClassName,
  hoverScale,
  mediaFitClassName,
  mode,
  priority,
  canHover,
  fitStrategy,
  containerAspectRatio,
  mediaWidth,
  mediaHeight,
  muteControlVisibility,
  showPlaybackControl,
  deferVideoLoadUntilPlay,
  onPlaybackStateChange,
  stickyAutoplay,
  onEnded,
  focalX,
  focalY,
  disableNativeDrag,
  fallback,
}: VideoCardPlayerInnerProps) {
  const posterNeedsUnoptimized =
    normalizedPoster?.startsWith("blob:") || normalizedPoster?.startsWith("data:");
  const srcNeedsUnoptimized =
    normalizedSrc?.startsWith("blob:") || normalizedSrc?.startsWith("data:");

  const setStickyAutoplayEnabled = useVideoAutoplayStore((s) => s.setAutoplayEnabled);
  // Showroom center cards and market list cards opt in: their play/pause
  // toggle drives the shared sticky intent (like the mute button) across all cards.
  const linkStickyAutoplay = Boolean(
    stickyAutoplay && isVideo && mode === "ambient" && showPlaybackControl
  );

  // Hydration-safe initial state: the first client render must match the
  // server HTML, so it only uses props. Client-only inputs (the persisted
  // sticky-autoplay preference, prefers-reduced-motion, Save-Data) are
  // applied in a layout effect right after mount, before the browser paints
  // and before the visibility observer can report the card as playable.
  const [isPlaybackPaused, setIsPlaybackPaused] = useState(
    mode === "ambient" && showPlaybackControl && deferVideoLoadUntilPlay
  );
  const [hasActivatedPlayback, setHasActivatedPlayback] = useState(false);
  const mountPlaybackInputsRef = useRef({
    linkStickyAutoplay,
    mode,
    showPlaybackControl,
    deferVideoLoadUntilPlay,
  });
  // Apply client-only preferences after hydration and before painting; reading
  // them during render would make client and server HTML disagree.
  useLayoutEffect(() => {
    // Sticky intent (mute-button style): when the user has pressed play on
    // any card, newly focused showroom cards start playing on their own
    // (desktop and mobile) until the user presses pause. The inner player
    // remounts whenever a card becomes the focused showroom card, so applying
    // the persisted preference once on mount covers every focus change.
    // Data saver, reduced data and reduced motion always win: nothing starts
    // by itself then, even after an earlier press on Play.
    const inputs = mountPlaybackInputsRef.current;
    if (
      inputs.linkStickyAutoplay &&
      useVideoAutoplayStore.getState().autoplayEnabled &&
      !prefersNoVideoAutoplay()
    ) {
      setIsPlaybackPaused(false);
      setHasActivatedPlayback(true);
      return;
    }
    if (
      getInitialAmbientPlaybackPaused(
        inputs.mode,
        inputs.showPlaybackControl,
        inputs.deferVideoLoadUntilPlay
      )
    ) {
      setIsPlaybackPaused(true);
    }
  }, []);
  const [tapIndicator, setTapIndicator] = useState<{
    key: number;
    action: "play" | "pause";
  } | null>(null);
  const managedVideoSrc =
    isVideo && deferVideoLoadUntilPlay && !hasActivatedPlayback ? undefined : normalizedSrc;
  const shouldAutoplay = !isPlaybackPaused;
  const { videoRef, reducedMotion } = useVideoVisibility(
    managedVideoSrc,
    shouldAutoplay,
    hasActivatedPlayback
  );
  // Follow play/pause pressed on any other card (feed cards, other pages)
  // while this showroom card stays mounted.
  useEffect(() => {
    if (!linkStickyAutoplay) return;
    return useVideoAutoplayStore.subscribe((state, previous) => {
      if (state.autoplayEnabled === previous.autoplayEnabled) return;
      if (state.autoplayEnabled) {
        if (prefersNoVideoAutoplay()) return;
        setIsPlaybackPaused(false);
        setHasActivatedPlayback(true);
      } else {
        videoRef.current?.pause();
        setIsPlaybackPaused(true);
      }
    });
  }, [linkStickyAutoplay, videoRef]);
  const [videoReady, setVideoReady] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const isPlaying = useVideoPlaying(videoRef, normalizedSrc);
  const buffering = useVideoBuffering(videoRef, normalizedSrc);
  const [hasError, setHasError] = useState(false);
  const [posterError, setPosterError] = useState(false);
  const aspectRatioKey = `${normalizedSrc ?? ""}|${normalizedPoster ?? ""}|${mediaWidth ?? ""}|${mediaHeight ?? ""}`;
  const [measuredMediaAspectRatio, setMeasuredMediaAspectRatio] = useState<{
    key: string;
    value: number;
  } | null>(null);
  const mediaAspectRatio =
    measuredMediaAspectRatio?.key === aspectRatioKey
      ? measuredMediaAspectRatio.value
      : getInitialMediaAspectRatio(mediaWidth, mediaHeight);

  const usesSmartFit = shouldUseSmartFit(fitStrategy, mediaAspectRatio, containerAspectRatio);
  const showSmartFitBackdrop = usesSmartFit && canHover;
  const focalPositionStyle = !usesSmartFit ? getFocalPositionStyle(focalX, focalY) : undefined;
  const backgroundMediaSrc = normalizedPoster || normalizedSrc;
  const animatedMediaClassName = getAnimatedMediaClassName(
    mediaFitClassName,
    usesSmartFit,
    hoverScale,
    mediaClassName
  );
  const foregroundMediaClassName = getForegroundMediaClassName(
    mediaFitClassName,
    usesSmartFit,
    mediaClassName
  );
  const showMuteControl =
    isVideo &&
    muteControlVisibility !== "hidden" &&
    !hasError &&
    (!reducedMotion || hasActivatedPlayback) &&
    (muteControlVisibility === "always" || mode === "interactive");
  const showPlaybackToggle = isVideo && mode === "ambient" && showPlaybackControl && !hasError;
  const canDisplayVideo = !reducedMotion || hasActivatedPlayback;
  const hasUsablePoster = Boolean(normalizedPoster && !posterError);
  const videoHasPreviewFrame = hasVideoFrame || videoReady;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const onPlaying = () => {
      setVideoReady(true);
      setHasVideoFrame(true);
      setHasError(false);
    };
    const onPlay = () => setHasActivatedPlayback(true);
    const onLoadedMetadata = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: el.videoWidth / el.videoHeight,
        });
      }
    };
    const onLoadedData = () => setHasVideoFrame(true);
    const onEmptied = () => {
      if (!el.hasAttribute("src")) {
        setVideoReady(false);
        setHasVideoFrame(false);
      }
    };
    const onEndedNative = () => handleVideoEnd(el, onEnded);

    el.addEventListener("playing", onPlaying);
    el.addEventListener("play", onPlay);
    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("loadeddata", onLoadedData);
    el.addEventListener("emptied", onEmptied);
    el.addEventListener("ended", onEndedNative);
    return () => {
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("loadeddata", onLoadedData);
      el.removeEventListener("emptied", onEmptied);
      el.removeEventListener("ended", onEndedNative);
    };
  }, [aspectRatioKey, videoRef, onEnded]);

  // Sync external pause/play events (e.g. global manager arbitration) back to
  // the showroom's isActiveVideoPaused state so the slide timer pauses properly.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !onPlaybackStateChange || !showPlaybackControl) return;

    const onExternalPause = () => {
      onPlaybackStateChange(false);
    };
    const onExternalPlay = () => {
      onPlaybackStateChange(true);
    };

    el.addEventListener("pause", onExternalPause);
    el.addEventListener("play", onExternalPlay);
    return () => {
      el.removeEventListener("pause", onExternalPause);
      el.removeEventListener("play", onExternalPlay);
    };
  }, [videoRef, onPlaybackStateChange, showPlaybackControl]);

  const handleImageLoad = useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: image.naturalWidth / image.naturalHeight,
        });
      }
    },
    [aspectRatioKey]
  );

  const handlePosterError = useCallback(() => {
    setPosterError(true);
  }, []);

  const handleNativeDragStart = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (disableNativeDrag) {
        event.preventDefault();
      }
    },
    [disableNativeDrag]
  );

  const handleVideoClick = useCallback(
    (e: React.MouseEvent | React.KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!videoRef.current) return;

      if (videoRef.current.paused) {
        videoRef.current.play().catch(() => {
          /* autoplay may still be blocked */
        });
        setTapIndicator({ key: Date.now(), action: "play" });
      } else {
        videoRef.current.pause();
        setTapIndicator({ key: Date.now(), action: "pause" });
      }
    },
    [videoRef]
  );

  const togglePlayback = useCallback(
    (event: React.SyntheticEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const el = videoRef.current;
      if (!el) return;

      if (el.paused) {
        if (normalizedSrc && el.getAttribute("src") !== normalizedSrc) {
          el.src = normalizedSrc;
        }
        // play() already waits for buffering. A separate canplay listener could
        // restart the video after the user pauses or another card takes over.
        el.play().catch((error: unknown) => {
          // Stopped by a newer load or pause, or a missing light copy (HD follows
          // by itself): the press still stands. Otherwise the button shows again.
          if (error instanceof DOMException && error.name === "AbortError") return;
          if (isLightCopyUrl(normalizedSrc)) return;
          setIsPlaybackPaused(true);
        });
        setIsPlaybackPaused(false);
        setHasActivatedPlayback(true);
        // Sticky intent (mute-button style): keep auto-playing the next cards.
        if (linkStickyAutoplay) setStickyAutoplayEnabled(true);
        return;
      }

      el.pause();
      setIsPlaybackPaused(true);
      onPlaybackStateChange?.(false);
      // Sticky intent: stop auto-playing until the user presses play again.
      if (linkStickyAutoplay) setStickyAutoplayEnabled(false);
    },
    [normalizedSrc, onPlaybackStateChange, videoRef, linkStickyAutoplay, setStickyAutoplayEnabled]
  );

  const handleError = useCallback((event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!isMissingLightCopy(event.currentTarget)) setHasError(true);
  }, []);

  const handleRetry = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setHasError(false);
      setVideoReady(false);
      setHasVideoFrame(false);

      const el = videoRef.current;
      if (el && normalizedSrc) {
        // Assigning the address loads it again; play() inside the press waits for data.
        el.src = normalizedSrc;
        setIsPlaybackPaused(false);
        setHasActivatedPlayback(true);
        el.play().catch(() => {
          // A second failure shows the message again (handleError).
        });
      }
    },
    [videoRef, normalizedSrc]
  );

  if (!isVideo) {
    if (!normalizedSrc || posterError) {
      return <MediaFallback fallback={fallback} />;
    }

    if (usesSmartFit) {
      return (
        <div
          className={cn("relative h-full w-full", className)}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
        >
          {showSmartFitBackdrop ? (
            <SmartFitBackdrop src={backgroundMediaSrc} />
          ) : (
            <SmartFitStaticBackdrop />
          )}
          <RetryOnceImage
            src={normalizedSrc}
            alt={alt}
            fill
            className={foregroundMediaClassName}
            sizes={sizes}
            priority={priority}
            onLoad={handleImageLoad}
            onError={handlePosterError}
            data-media-fit="smart"
            unoptimized={srcNeedsUnoptimized ? true : undefined}
            draggable={disableNativeDrag ? false : undefined}
            onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
          />
        </div>
      );
    }

    return (
      <>
        <RetryOnceImage
          src={normalizedSrc}
          alt={alt}
          fill
          className={cn(animatedMediaClassName, "focal-position-object")}
          style={focalPositionStyle}
          sizes={sizes}
          priority={priority}
          onLoad={handleImageLoad}
          onError={handlePosterError}
          data-media-fit="cover"
          unoptimized={srcNeedsUnoptimized ? true : undefined}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        />
      </>
    );
  }

  if (mode === "ambient") {
    return (
      <div
        className={cn("relative h-full w-full", className)}
        data-media-fit={usesSmartFit ? "smart" : "cover"}
      >
        {showSmartFitBackdrop ? <SmartFitBackdrop src={backgroundMediaSrc} /> : null}

        {hasUsablePoster ? (
          <RetryOnceImage
            src={normalizedPoster!}
            alt={alt || "Video cover"}
            fill
            className={cn(
              "absolute inset-0 z-[2] transition-opacity duration-300",
              foregroundMediaClassName,
              "focal-position-object",
              videoReady && !hasError && canDisplayVideo && !isPlaybackPaused
                ? "opacity-0"
                : "opacity-100"
            )}
            style={focalPositionStyle}
            sizes={sizes}
            priority={priority}
            onLoad={handleImageLoad}
            onError={handlePosterError}
            data-media-fit={usesSmartFit ? "smart" : "cover"}
            unoptimized={posterNeedsUnoptimized ? true : undefined}
            draggable={disableNativeDrag ? false : undefined}
            onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
          />
        ) : !videoHasPreviewFrame || hasError ? (
          <MediaFallback fallback={fallback} />
        ) : null}

        <PostVideo
          ref={videoRef}
          preload={hasUsablePoster ? "none" : "metadata"}
          loop={!onEnded}
          muted
          playsInline
          aria-label={alt ? `${alt} video` : "Video preview"}
          onError={handleError}
          className={cn(
            "absolute inset-0 z-[3] h-full w-full transition-opacity duration-300",
            foregroundMediaClassName,
            "focal-position-object",
            hasError ||
              (hasUsablePoster
                ? !videoReady || !canDisplayVideo || isPlaybackPaused
                : !videoHasPreviewFrame)
              ? "opacity-0"
              : "opacity-100"
          )}
          style={focalPositionStyle}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        />

        <MuteButton videoRef={videoRef} showMuteControl={showMuteControl} />
        {hasError && fallback ? (
          <MediaFallback fallback={fallback} className="z-20 bg-black/25 backdrop-blur-sm" />
        ) : hasError && showPlaybackToggle ? (
          <div
            role="button"
            tabIndex={0}
            data-carousel-control="true"
            className="absolute inset-0 z-20 flex cursor-pointer flex-col items-center justify-center gap-2 bg-black/40 backdrop-blur-sm"
            onClick={handleRetry}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") handleRetry(e);
            }}
            aria-label="Retry loading video"
          >
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <span className="text-xs font-medium text-white/90">Video unavailable</span>
          </div>
        ) : showPlaybackToggle ? (
          <>
            <button
              type="button"
              data-carousel-control="true"
              className="absolute bottom-2 left-1/2 z-[12] inline-flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full text-white before:absolute before:inset-1.5 before:rounded-full before:bg-brand-green-950/75 before:ring-1 before:ring-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const nextAction = !isPlaying ? "play" : "pause";
                togglePlayback(e);
                setTapIndicator({ key: Date.now(), action: nextAction });
              }}
              aria-label={!isPlaying ? "Play video" : "Pause video"}
            >
              {!isPlaying ? (
                <Play className="relative h-4 w-4 fill-white" aria-hidden="true" />
              ) : (
                <Pause className="relative h-4 w-4 fill-white" aria-hidden="true" />
              )}
            </button>
            {buffering ? <BufferingSpinner /> : null}
            {tapIndicator && !(buffering && tapIndicator.action === "play") ? (
              <FeedTapIndicator key={tapIndicator.key} action={tapIndicator.action} />
            ) : null}
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn("relative h-full w-full group/video", className)}
      data-media-fit={usesSmartFit ? "smart" : "cover"}
    >
      {showSmartFitBackdrop ? <SmartFitBackdrop src={backgroundMediaSrc} /> : null}

      {hasUsablePoster ? (
        <RetryOnceImage
          src={normalizedPoster!}
          alt={alt || "Video cover"}
          fill
          className={cn(
            "absolute inset-0 z-[2] transition-opacity duration-300",
            foregroundMediaClassName,
            "focal-position-object",
            videoReady && !hasError ? "opacity-0" : "opacity-100"
          )}
          style={focalPositionStyle}
          sizes={sizes}
          priority={priority}
          {...(priority ? {} : { loading: "lazy" as const })}
          onLoad={handleImageLoad}
          onError={handlePosterError}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
          unoptimized={posterNeedsUnoptimized ? true : undefined}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        />
      ) : !videoHasPreviewFrame || hasError ? (
        <MediaFallback fallback={fallback} />
      ) : null}

      <PostVideo
        ref={videoRef}
        preload={hasUsablePoster ? "none" : "metadata"}
        loop
        muted
        playsInline
        aria-label={alt ? `${alt} video` : "Video preview"}
        onError={handleError}
        className={cn(
          "absolute inset-0 z-[3] h-full w-full transition-opacity duration-300",
          foregroundMediaClassName,
          "focal-position-object",
          hasError || (hasUsablePoster ? !videoReady : !videoHasPreviewFrame)
            ? "opacity-0"
            : "opacity-100"
        )}
        style={focalPositionStyle}
        data-media-fit={usesSmartFit ? "smart" : "cover"}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
      />

      {hasError && fallback ? (
        <MediaFallback fallback={fallback} className="z-20 bg-black/25 backdrop-blur-sm" />
      ) : hasError ? (
        <div
          role="button"
          tabIndex={0}
          className="absolute inset-0 z-20 flex cursor-pointer flex-col items-center justify-center gap-2 bg-black/40 backdrop-blur-sm"
          onClick={handleRetry}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") handleRetry(e);
          }}
          aria-label="Retry loading video"
        >
          <AlertTriangle className="h-5 w-5 text-amber-400" />
          <span className="text-xs font-medium text-white/90">Video unavailable</span>
        </div>
      ) : null}

      <MuteButton videoRef={videoRef} showMuteControl={showMuteControl} />

      {!hasError ? (
        <div
          role="button"
          tabIndex={0}
          className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
          onClick={handleVideoClick}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleVideoClick(e as unknown as React.MouseEvent);
            }
          }}
          aria-label={isPlaying ? "Pause video preview" : "Play video"}
          data-carousel-control="true"
        />
      ) : null}

      {!hasError && !isPlaying ? (
        <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/55 text-white shadow-lg">
            <Play className="h-6 w-6 fill-white pl-0.5" />
          </div>
        </div>
      ) : null}

      {tapIndicator ? (
        <FeedTapIndicator key={tapIndicator.key} action={tapIndicator.action} />
      ) : null}
    </div>
  );
}

interface HoverVideoPlayerProps {
  normalizedSrc?: string;
  normalizedPoster?: string;
  alt: string;
  sizes: string;
  className?: string;
  mediaClassName?: string;
  hoverScale: boolean;
  mediaFitClassName: string;
  priority: boolean;
  fitStrategy: MediaFitStrategy;
  containerAspectRatio: number;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  muteControlVisibility: MuteControlVisibility;
  focalX?: number | null;
  focalY?: number | null;
  disableNativeDrag: boolean;
  fallback?: ReactNode;
}

function HoverVideoPlayer({
  normalizedSrc,
  normalizedPoster,
  alt,
  sizes,
  className,
  mediaClassName,
  hoverScale,
  mediaFitClassName,
  priority,
  fitStrategy,
  containerAspectRatio,
  mediaWidth,
  mediaHeight,
  muteControlVisibility,
  focalX,
  focalY,
  disableNativeDrag,
  fallback,
}: HoverVideoPlayerProps) {
  const posterNeedsUnoptimized =
    normalizedPoster?.startsWith("blob:") || normalizedPoster?.startsWith("data:");

  const { videoRef, containerRef, reducedMotion, isHovering, isPlaying, togglePlayback } =
    useVideoHover(normalizedSrc);
  const [videoReady, setVideoReady] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [posterError, setPosterError] = useState(false);
  const aspectRatioKey = `${normalizedSrc ?? ""}|${normalizedPoster ?? ""}|${mediaWidth ?? ""}|${mediaHeight ?? ""}`;
  const [measuredMediaAspectRatio, setMeasuredMediaAspectRatio] = useState<{
    key: string;
    value: number;
  } | null>(null);
  const mediaAspectRatio =
    measuredMediaAspectRatio?.key === aspectRatioKey
      ? measuredMediaAspectRatio.value
      : getInitialMediaAspectRatio(mediaWidth, mediaHeight);
  const [hoverProgress, setHoverProgress] = useState(0);

  const usesSmartFit = shouldUseSmartFit(fitStrategy, mediaAspectRatio, containerAspectRatio);
  const focalPositionStyle = !usesSmartFit ? getFocalPositionStyle(focalX, focalY) : undefined;
  const backgroundMediaSrc = normalizedPoster || normalizedSrc;
  const animatedMediaClassName = getAnimatedMediaClassName(
    mediaFitClassName,
    usesSmartFit,
    hoverScale,
    mediaClassName
  );
  const foregroundMediaClassName = getForegroundMediaClassName(
    mediaFitClassName,
    usesSmartFit,
    mediaClassName
  );
  const showMuteControl =
    muteControlVisibility !== "hidden" &&
    !hasError &&
    (!reducedMotion || isPlaying || videoReady) &&
    muteControlVisibility === "always";
  const hasUsablePoster = Boolean(normalizedPoster && !posterError);
  const videoHasPreviewFrame = hasVideoFrame || videoReady;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const onPlaying = () => {
      setVideoReady(true);
      setHasVideoFrame(true);
      setHasError(false);
    };
    const onLoadedMetadata = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: el.videoWidth / el.videoHeight,
        });
      }
    };
    const onLoadedData = () => setHasVideoFrame(true);
    const onEmptied = () => {
      if (!el.hasAttribute("src")) {
        setVideoReady(false);
        setHasVideoFrame(false);
      }
    };

    el.addEventListener("playing", onPlaying);
    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("loadeddata", onLoadedData);
    el.addEventListener("emptied", onEmptied);
    return () => {
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("loadeddata", onLoadedData);
      el.removeEventListener("emptied", onEmptied);
    };
  }, [aspectRatioKey, videoRef]);

  // Track hover playback progress for YouTube-style red progress bar
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isHovering) return;

    const onTimeUpdate = () => {
      if (el.duration > 0) {
        setHoverProgress((el.currentTime / el.duration) * 100);
      }
    };

    el.addEventListener("timeupdate", onTimeUpdate);
    return () => el.removeEventListener("timeupdate", onTimeUpdate);
  }, [videoRef, isHovering]);

  const handleError = useCallback((event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!isMissingLightCopy(event.currentTarget)) setHasError(true);
  }, []);

  const handlePosterError = useCallback(() => {
    setPosterError(true);
  }, []);

  const handleNativeDragStart = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (disableNativeDrag) {
        event.preventDefault();
      }
    },
    [disableNativeDrag]
  );

  const handleImageLoad = useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: image.naturalWidth / image.naturalHeight,
        });
      }
    },
    [aspectRatioKey]
  );

  if (!normalizedSrc) {
    if (!normalizedPoster || posterError) {
      return <MediaFallback fallback={fallback} />;
    }

    if (usesSmartFit) {
      return (
        <div
          className={cn("relative h-full w-full", className)}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
        >
          <SmartFitBackdrop src={backgroundMediaSrc} />
          <RetryOnceImage
            src={normalizedPoster}
            alt={alt}
            fill
            className={foregroundMediaClassName}
            sizes={sizes}
            priority={priority}
            onLoad={handleImageLoad}
            onError={handlePosterError}
            data-media-fit="smart"
            unoptimized={posterNeedsUnoptimized ? true : undefined}
            draggable={disableNativeDrag ? false : undefined}
            onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
          />
        </div>
      );
    }

    return (
      <RetryOnceImage
        src={normalizedPoster}
        alt={alt}
        fill
        className={cn(animatedMediaClassName, "focal-position-object")}
        style={focalPositionStyle}
        sizes={sizes}
        priority={priority}
        onLoad={handleImageLoad}
        onError={handlePosterError}
        data-media-fit="cover"
        unoptimized={posterNeedsUnoptimized ? true : undefined}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn("relative h-full w-full", className)}
      data-media-fit={usesSmartFit ? "smart" : "cover"}
    >
      {usesSmartFit ? <SmartFitBackdrop src={backgroundMediaSrc} /> : null}

      {hasUsablePoster ? (
        <RetryOnceImage
          src={normalizedPoster!}
          alt={alt || "Video cover"}
          fill
          className={cn(
            "absolute inset-0 z-[2] transition-opacity duration-300",
            foregroundMediaClassName,
            "focal-position-object",
            videoReady && !hasError ? "opacity-0" : "opacity-100"
          )}
          style={focalPositionStyle}
          sizes={sizes}
          priority={priority}
          onLoad={handleImageLoad}
          onError={handlePosterError}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
          unoptimized={posterNeedsUnoptimized ? true : undefined}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        />
      ) : !videoHasPreviewFrame || hasError ? (
        <MediaFallback fallback={fallback} />
      ) : null}

      <PostVideo
        ref={videoRef}
        preload={hasUsablePoster ? "none" : "metadata"}
        loop
        muted
        playsInline
        aria-label={alt ? `${alt} video` : "Video preview"}
        onError={handleError}
        className={cn(
          "absolute inset-0 z-[3] h-full w-full transition-opacity duration-300",
          usesSmartFit ? foregroundMediaClassName : animatedMediaClassName,
          "focal-position-object",
          hasError || (hasUsablePoster ? !videoReady : !videoHasPreviewFrame)
            ? "opacity-0"
            : "opacity-100"
        )}
        style={focalPositionStyle}
        data-media-fit={usesSmartFit ? "smart" : "cover"}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
      />

      <MuteButton videoRef={videoRef} showMuteControl={showMuteControl} />

      {!hasError && reducedMotion ? (
        <button
          type="button"
          data-carousel-control="true"
          aria-label={isPlaying ? "Pause video" : "Play video"}
          className="absolute bottom-3 left-3 z-[13] inline-flex min-h-11 items-center gap-2 rounded-full bg-black/60 px-3 text-xs font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            togglePlayback();
          }}
        >
          {isPlaying ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {isPlaying ? "Pause" : "Play"}
        </button>
      ) : null}

      {/* The quiet 2 px white line, as on every player, during hover playback */}
      {isHovering && videoReady && !hasError && !reducedMotion ? (
        <div className="absolute bottom-0 left-0 z-[9] h-0.5 w-full bg-white/25">
          <div
            className="h-full bg-white/75 transition-[width] duration-200 ease-linear"
            style={getProgressWidthStyle(hoverProgress)}
          />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Feed tap indicator (YouTube-style fade-out icon)                    */
/* ------------------------------------------------------------------ */

function FeedTapIndicator({ action }: { action: "play" | "pause" }) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 800);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[12] flex items-center justify-center animate-feed-tap-indicator"
      aria-hidden="true"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/55 text-white shadow-lg">
        {action === "play" ? (
          <Play className="h-6 w-6 fill-white pl-0.5" />
        ) : (
          <Pause className="h-6 w-6 fill-white" />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Mobile feed video player (tap opens the post, play button plays inline) */
/* ------------------------------------------------------------------ */

interface FeedVideoPlayerProps {
  normalizedSrc?: string;
  normalizedPoster?: string;
  alt: string;
  sizes: string;
  className?: string;
  mediaClassName?: string;
  hoverScale: boolean;
  mediaFitClassName: string;
  priority: boolean;
  fitStrategy: MediaFitStrategy;
  containerAspectRatio: number;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  muteControlVisibility: MuteControlVisibility;
  focalX?: number | null;
  focalY?: number | null;
  onEnded?: () => boolean | void;
  feedPlaybackActive: boolean;
  disableNativeDrag: boolean;
  fallback?: ReactNode;
}

function FeedVideoPlayer({
  normalizedSrc,
  normalizedPoster,
  alt,
  sizes,
  className,
  mediaClassName,
  hoverScale: _hoverScale,
  mediaFitClassName,
  priority,
  fitStrategy,
  containerAspectRatio,
  mediaWidth,
  mediaHeight,
  muteControlVisibility,
  focalX,
  focalY,
  onEnded,
  feedPlaybackActive,
  disableNativeDrag,
  fallback,
}: FeedVideoPlayerProps) {
  const posterNeedsUnoptimized =
    normalizedPoster?.startsWith("blob:") || normalizedPoster?.startsWith("data:");

  const { videoRef, isPlaying, togglePlayback, reducedMotion } = useVideoFeed(
    normalizedSrc,
    feedPlaybackActive
  );
  const buffering = useVideoBuffering(videoRef, normalizedSrc);
  const [videoReady, setVideoReady] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [posterError, setPosterError] = useState(false);
  const aspectRatioKey = `${normalizedSrc ?? ""}|${normalizedPoster ?? ""}|${mediaWidth ?? ""}|${mediaHeight ?? ""}`;
  const [measuredMediaAspectRatio, setMeasuredMediaAspectRatio] = useState<{
    key: string;
    value: number;
  } | null>(null);
  const mediaAspectRatio =
    measuredMediaAspectRatio?.key === aspectRatioKey
      ? measuredMediaAspectRatio.value
      : getInitialMediaAspectRatio(mediaWidth, mediaHeight);
  const [tapIndicator, setTapIndicator] = useState<{
    key: number;
    action: "play" | "pause";
  } | null>(null);
  const tapKeyRef = useRef(0);

  const usesSmartFit = shouldUseSmartFit(fitStrategy, mediaAspectRatio, containerAspectRatio);
  const focalPositionStyle = !usesSmartFit ? getFocalPositionStyle(focalX, focalY) : undefined;
  const foregroundMediaClassName = getForegroundMediaClassName(
    mediaFitClassName,
    usesSmartFit,
    mediaClassName
  );
  const showMuteControl =
    muteControlVisibility !== "hidden" &&
    !hasError &&
    (!reducedMotion || isPlaying || videoReady) &&
    muteControlVisibility === "always";
  const hasUsablePoster = Boolean(normalizedPoster && !posterError);
  const videoHasPreviewFrame = hasVideoFrame || videoReady;

  // A pause should preserve the frame the viewer was watching.
  const showPoster = !videoReady || hasError;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const onPlaying = () => {
      setVideoReady(true);
      setHasVideoFrame(true);
      setHasError(false);
    };
    const onLoadedMetadata = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: el.videoWidth / el.videoHeight,
        });
      }
    };
    const onLoadedData = () => setHasVideoFrame(true);
    const onEmptied = () => {
      if (!el.hasAttribute("src")) {
        setVideoReady(false);
        setHasVideoFrame(false);
      }
    };

    const onEndedNative = () => handleVideoEnd(el, onEnded);

    el.addEventListener("playing", onPlaying);
    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("loadeddata", onLoadedData);
    el.addEventListener("emptied", onEmptied);
    el.addEventListener("ended", onEndedNative);
    return () => {
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("loadeddata", onLoadedData);
      el.removeEventListener("emptied", onEmptied);
      el.removeEventListener("ended", onEndedNative);
    };
  }, [aspectRatioKey, videoRef, onEnded]);

  const handleError = useCallback((event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!isMissingLightCopy(event.currentTarget)) setHasError(true);
  }, []);

  const handlePosterError = useCallback(() => {
    setPosterError(true);
  }, []);

  const handleNativeDragStart = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (disableNativeDrag) {
        event.preventDefault();
      }
    },
    [disableNativeDrag]
  );

  const handleImageLoad = useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        setMeasuredMediaAspectRatio({
          key: aspectRatioKey,
          value: image.naturalWidth / image.naturalHeight,
        });
      }
    },
    [aspectRatioKey]
  );

  const handleTap = useCallback(
    (e: React.MouseEvent | React.TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (hasError) return;

      const willPause = isPlaying;
      togglePlayback();

      tapKeyRef.current += 1;
      setTapIndicator({
        key: tapKeyRef.current,
        action: willPause ? "pause" : "play",
      });
    },
    [isPlaying, togglePlayback, hasError]
  );

  if (!normalizedSrc) {
    if (!normalizedPoster || posterError) {
      return <MediaFallback fallback={fallback} />;
    }

    return (
      <RetryOnceImage
        src={normalizedPoster}
        alt={alt}
        fill
        className={cn(
          getForegroundMediaClassName(mediaFitClassName, usesSmartFit, mediaClassName),
          "focal-position-object"
        )}
        style={focalPositionStyle}
        sizes={sizes}
        priority={priority}
        onLoad={handleImageLoad}
        onError={handlePosterError}
        data-media-fit={usesSmartFit ? "smart" : "cover"}
        unoptimized={posterNeedsUnoptimized ? true : undefined}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
      />
    );
  }

  return (
    <div
      className={cn("relative h-full w-full", className)}
      data-media-fit={usesSmartFit ? "smart" : "cover"}
    >
      {usesSmartFit ? <SmartFitStaticBackdrop /> : null}

      {/* Keep the decoded frame visible when paused; the poster is for loading. */}
      {hasUsablePoster ? (
        <RetryOnceImage
          src={normalizedPoster!}
          alt={alt || "Video cover"}
          fill
          className={cn(
            "absolute inset-0 z-[2] transition-opacity duration-300",
            foregroundMediaClassName,
            "focal-position-object",
            showPoster ? "opacity-100" : "opacity-0"
          )}
          style={focalPositionStyle}
          sizes={sizes}
          priority={priority}
          onLoad={handleImageLoad}
          onError={handlePosterError}
          data-media-fit={usesSmartFit ? "smart" : "cover"}
          unoptimized={posterNeedsUnoptimized ? true : undefined}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        />
      ) : !videoHasPreviewFrame || hasError ? (
        <MediaFallback fallback={fallback} />
      ) : null}

      {/* Video element */}
      <PostVideo
        ref={videoRef}
        preload={hasUsablePoster ? "none" : "metadata"}
        loop={!onEnded}
        muted
        playsInline
        aria-label={alt ? `${alt} video` : "Video preview"}
        onError={handleError}
        className={cn(
          "absolute inset-0 z-[3] h-full w-full transition-opacity duration-300",
          foregroundMediaClassName,
          "focal-position-object",
          hasError || (hasUsablePoster ? !videoReady : !videoHasPreviewFrame)
            ? "opacity-0"
            : "opacity-100"
        )}
        style={focalPositionStyle}
        data-media-fit={usesSmartFit ? "smart" : "cover"}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
      />

      {/* A tap anywhere else on the card opens the post (the card's link sits
          under these controls); this round play button plays inline. */}
      {!hasError && !isPlaying ? (
        <div className="pointer-events-none absolute inset-0 z-[11] flex items-center justify-center">
          <button
            type="button"
            data-carousel-control="true"
            data-video-preview="true"
            className="pointer-events-auto inline-flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white shadow-lg transition-colors select-none touch-manipulation hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleTap}
            aria-label={alt ? `Play video: ${alt}` : "Play video"}
          >
            <Play className="h-5 w-5 translate-x-px fill-white" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {!hasError && isPlaying ? (
        <button
          type="button"
          data-carousel-control="true"
          className="absolute bottom-1.5 left-1/2 z-[13] inline-flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full text-white touch-manipulation before:absolute before:inset-1.5 before:rounded-full before:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={handleTap}
          aria-label="Pause video"
        >
          <Pause className="relative h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}

      {buffering && !hasError ? <BufferingSpinner /> : null}

      {/* Tap indicator — YouTube-style fade-out circle */}
      {tapIndicator && !(buffering && tapIndicator.action === "play") ? (
        <FeedTapIndicator key={tapIndicator.key} action={tapIndicator.action} />
      ) : null}

      <MuteButton videoRef={videoRef} showMuteControl={showMuteControl} />
    </div>
  );
}
