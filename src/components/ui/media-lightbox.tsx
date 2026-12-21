"use client";

import { PostVideo } from "@/components/ui/post-video";
import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { VideoSoundButton } from "@/components/ui/video-sound-button";
import { VideoQualityButton } from "@/components/ui/video-quality-button";
import { useVideoSource, useVideoSourceHydrated } from "@/hooks/use-video-source";
import { isLightCopyUrl } from "@/lib/media/video-copies";
import { useGlobalMute } from "@/hooks/use-global-mute";
import { ChevronLeft, ChevronRight, Maximize2, Pause, Play, RotateCcw, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { triggerHaptic } from "@/lib/utils/haptics";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { releaseVideoElement } from "@/lib/media/video-element";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useVideoPlaybackManager } from "@/contexts/video-playback-context";
import {
  phoneVideoFullscreen,
  toggleFullscreen,
  useFullscreenActive,
} from "@/lib/utils/fullscreen";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

export interface MediaItem {
  url: string;
  kind: "photo" | "video";
  poster?: string;
}

interface MediaLightboxProps {
  items: MediaItem[];
  startIndex?: number;
  isOpen: boolean;
  onClose: () => void;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function clamp(v: number, min: number, max: number) {
  return Math.min(Math.max(v, min), max);
}

function dist(a: React.Touch, b: React.Touch) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function MediaLightbox({ items, startIndex = 0, isOpen, onClose }: MediaLightboxProps) {
  const reducedMotion = useReducedMotion();
  const manager = useVideoPlaybackManager();

  /* ---- exclusive playback lock: pause all background videos while lightbox is open ---- */
  useEffect(() => {
    if (isOpen) {
      manager.claimExclusive("media-lightbox");
    }
    return () => {
      manager.releaseExclusive("media-lightbox");
    };
  }, [isOpen, manager]);

  /* ---- slide state ---- */
  const [index, setIndex] = useState(startIndex);
  // Sync startIndex when dialog opens — legitimate prop→state derivation
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing external prop to internal state on open
    if (isOpen) setIndex(startIndex);
  }, [isOpen, startIndex]);

  const item = items[index] as MediaItem | undefined;
  const total = items.length;

  /* ---- zoom state ---- */
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const isZoomed = scale > 1.05;
  const mediaTransformRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = mediaTransformRef.current;
    if (!node) return;

    node.style.transform = `scale(${scale}) translate(${translate.x / scale}px, ${translate.y / scale}px)`;
  }, [scale, translate]);

  const resetZoom = useCallback(() => {
    setScale(1);
    setTranslate({ x: 0, y: 0 });
  }, []);

  /* ---- video state ---- */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const attachVideoRef = useCallback((node: HTMLVideoElement | null) => {
    const previous = videoRef.current;
    if (previous && previous !== node) {
      releaseVideoElement(previous);
    }
    videoRef.current = node;
  }, []);
  const [isPlaying, setIsPlaying] = useState(false);
  const [failedVideoUrl, setFailedVideoUrl] = useState<string | null>(null);
  const [videoRetryKey, setVideoRetryKey] = useState(0);
  const { isMuted, toggleMute } = useGlobalMute(videoRef);
  // The shown video's width / height, so its box (and the controls on it)
  // fits a portrait or landscape video instead of a 16:9 frame.
  const [videoShape, setVideoShape] = useState<{ url: string; ratio: number } | null>(null);

  /* ---- navigation ---- */
  const canPrev = index > 0;
  const canNext = index < total - 1;

  const goTo = useCallback(
    (i: number) => {
      if (isZoomed) return;
      if (i >= 0 && i < total) {
        setIndex(i);
        setScale(1);
        setTranslate({ x: 0, y: 0 });
        setIsPlaying(false);
      }
    },
    [isZoomed, total]
  );

  /* ---- keyboard ---- */
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "ArrowLeft" && canPrev) goTo(index - 1);
      if (e.key === "ArrowRight" && canNext) goTo(index + 1);
    },
    [canPrev, canNext, goTo, index]
  );

  /* ---- swipe ---- */
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (isZoomed) return; // swipe disabled while zoomed
      if (e.touches.length === 1) {
        touchStart.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
      }
    },
    [isZoomed]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (!touchStart.current || isZoomed) return;
      const dx = e.changedTouches[0].clientX - touchStart.current.x;
      if (Math.abs(dx) > 50) {
        if (dx < 0 && canNext) goTo(index + 1);
        if (dx > 0 && canPrev) goTo(index - 1);
      }
      touchStart.current = null;
    },
    [isZoomed, canNext, canPrev, goTo, index]
  );

  /* ---- double-tap / double-click zoom ---- */
  const lastTapRef = useRef(0);

  const handleDoubleTap = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      if (item?.kind !== "photo") return;
      if (isZoomed) {
        resetZoom();
      } else {
        const originX = ((clientX - rect.left) / rect.width - 0.5) * -200;
        const originY = ((clientY - rect.top) / rect.height - 0.5) * -200;
        setScale(2);
        setTranslate({ x: originX, y: originY });
      }
    },
    [isZoomed, resetZoom, item?.kind]
  );

  const handleMediaClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const now = Date.now();
      if (now - lastTapRef.current < 350) {
        handleDoubleTap(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    },
    [handleDoubleTap]
  );

  const handleMediaTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length > 0) return; // still touching
      const now = Date.now();
      const touch = e.changedTouches[0];
      if (now - lastTapRef.current < 350) {
        handleDoubleTap(touch.clientX, touch.clientY, e.currentTarget.getBoundingClientRect());
        lastTapRef.current = 0;
        e.preventDefault();
      } else {
        lastTapRef.current = now;
      }
    },
    [handleDoubleTap]
  );

  /* ---- pinch zoom ---- */
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null);

  const handlePinchMove = useCallback(
    (e: React.TouchEvent) => {
      if (item?.kind !== "photo") return;
      if (e.touches.length === 2) {
        const d = dist(e.touches[0], e.touches[1]);
        if (!pinchRef.current) {
          pinchRef.current = { dist: d || 1, scale };
        } else {
          const ratio = pinchRef.current.dist > 0 ? d / pinchRef.current.dist : 1;
          setScale(clamp(pinchRef.current.scale * ratio, 1, 3));
        }
        e.preventDefault();
      }
    },
    [item?.kind, scale]
  );

  const handlePinchEnd = useCallback(() => {
    pinchRef.current = null;
    if (scale <= 1.05) resetZoom();
  }, [scale, resetZoom]);

  /* ---- pan while zoomed ---- */
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const handlePanStart = useCallback(
    (e: React.TouchEvent) => {
      if (!isZoomed || e.touches.length !== 1) return;
      panRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        tx: translate.x,
        ty: translate.y,
      };
    },
    [isZoomed, translate]
  );

  const panBound = scale * 150;

  const handlePanMove = useCallback(
    (e: React.TouchEvent) => {
      if (!panRef.current || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - panRef.current.x;
      const dy = e.touches[0].clientY - panRef.current.y;
      setTranslate({
        x: clamp(panRef.current.tx + dx, -panBound, panBound),
        y: clamp(panRef.current.ty + dy, -panBound, panBound),
      });
      e.preventDefault();
    },
    [panBound]
  );

  const handlePanEnd = useCallback(() => {
    panRef.current = null;
  }, []);

  /* ---- combined touch handlers ---- */
  const onTouchStartCombined = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length === 2) {
        pinchRef.current = null; // reset for new pinch
      } else if (isZoomed && e.touches.length === 1) {
        handlePanStart(e);
      } else {
        handleTouchStart(e);
      }
    },
    [isZoomed, handlePanStart, handleTouchStart]
  );

  const onTouchMoveCombined = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length === 2) {
        handlePinchMove(e);
      } else if (isZoomed && e.touches.length === 1) {
        handlePanMove(e);
      }
    },
    [isZoomed, handlePinchMove, handlePanMove]
  );

  const onTouchEndCombined = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (pinchRef.current) {
        handlePinchEnd();
      } else if (isZoomed) {
        handlePanEnd();
      } else {
        handleTouchEnd(e);
      }
      handleMediaTouchEnd(e);
    },
    [isZoomed, handlePinchEnd, handlePanEnd, handleTouchEnd, handleMediaTouchEnd]
  );

  /* ---- mouse drag to pan (desktop) ---- */
  const mousePanRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!isZoomed) return;
      mousePanRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: translate.x,
        ty: translate.y,
      };
    },
    [isZoomed, translate]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!mousePanRef.current) return;
      setTranslate({
        x: clamp(mousePanRef.current.tx + (e.clientX - mousePanRef.current.x), -panBound, panBound),
        y: clamp(mousePanRef.current.ty + (e.clientY - mousePanRef.current.y), -panBound, panBound),
      });
    },
    [panBound]
  );

  const handleMouseUp = useCallback(() => {
    mousePanRef.current = null;
  }, []);

  /* ---- video controls ---- */
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }, []);

  // Full screen shows the whole gallery, so our sound, pause and arrow buttons
  // stay. Only where elements cannot go full screen (iPhone) does the video
  // use the phone's own player.
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const fullscreen = useFullscreenActive();
  const enterFullscreen = useCallback(() => {
    void toggleFullscreen(galleryRef.current, () => phoneVideoFullscreen(videoRef.current));
  }, []);

  /* ---- close handler ---- */
  const handleClose = useCallback(() => {
    triggerHaptic("light");
    resetZoom();
    onClose();
  }, [onClose, resetZoom]);

  // The light copy on slow mobile data, HD otherwise (or after the HD button).
  const playback = useVideoSource(item?.kind === "video" ? item.url : undefined);
  const playbackReady = useVideoSourceHydrated();

  // Release mobile hardware video decoder buffers when the lightbox closes while mounted.
  const activeVideoKey = item?.kind === "video" ? item.url : null;
  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen && video) {
      releaseVideoElement(video);
    }
  }, [isOpen, activeVideoKey, videoRetryKey]);

  if (!item) return null;

  // A video plays straight from the media host, even when its key has no extension.
  const normalizedUrl =
    item.kind === "video" ? normalizeVideoUrl(item.url) : normalizeMediaUrl(item.url);
  const resolvedVideoUrl = playback.hd ? normalizedUrl : (playback.src ?? normalizedUrl);
  const videoUrl = playbackReady || !playback.canChoose ? resolvedVideoUrl : undefined;
  const videoFailed = Boolean(videoUrl && failedVideoUrl === videoUrl);
  const normalizedPoster = item.poster ? normalizeMediaUrl(item.poster) : undefined;
  const videoRatio =
    item.kind === "video" && videoShape?.url === normalizedUrl ? videoShape.ratio : null;

  const transitionClass = reducedMotion ? "" : "transition-transform duration-200 ease-out";

  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />

        <DialogPrimitive.Content
          ref={galleryRef}
          className="fixed inset-0 z-[100] flex flex-col outline-none [&:fullscreen]:bg-black"
          onKeyDown={handleKeyDown}
          aria-label="Media gallery"
        >
          <DialogPrimitive.Title className="sr-only">
            Media viewer — {index + 1} of {total}
          </DialogPrimitive.Title>

          {/* ---- top bar ---- */}
          <div className="flex items-center justify-between px-4 pt-4 safe-area-inset-top">
            <span className="rounded-full bg-black/50 px-3 py-1 text-sm font-medium text-white/80">
              {index + 1} / {total}
            </span>

            <DialogPrimitive.Close asChild>
              <button
                className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20 transition-colors"
                aria-label="Close"
              >
                <X className="h-6 w-6" />
              </button>
            </DialogPrimitive.Close>
          </div>

          {/* ---- media area ---- */}
          <div
            className="relative flex-1 flex items-center justify-center overflow-hidden"
            onTouchStart={onTouchStartCombined}
            onTouchMove={onTouchMoveCombined}
            onTouchEnd={onTouchEndCombined}
            onClick={handleMediaClick}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            role="presentation"
          >
            {/* nav arrows */}
            {total > 1 && !isZoomed && (
              <>
                {canPrev && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goTo(index - 1);
                    }}
                    className="absolute left-3 z-20 rounded-full bg-black/60 p-2.5 text-white transition-colors hover:bg-black/80"
                    aria-label="Previous"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                )}
                {canNext && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goTo(index + 1);
                    }}
                    className="absolute right-3 z-20 rounded-full bg-black/60 p-2.5 text-white transition-colors hover:bg-black/80"
                    aria-label="Next"
                  >
                    <ChevronRight className="h-6 w-6" />
                  </button>
                )}
              </>
            )}

            {/* media container */}
            <div
              ref={mediaTransformRef}
              className={cn(
                "relative w-full max-w-5xl mx-4 select-none",
                item.kind === "photo"
                  ? "aspect-[3/4] sm:aspect-video"
                  : !videoRatio && "aspect-video",
                transitionClass,
                isZoomed && "cursor-grab active:cursor-grabbing"
              )}
              style={
                videoRatio
                  ? {
                      aspectRatio: String(videoRatio),
                      // Leaves room for the top bar and the thumbnail strip.
                      width: `min(100%, calc((100dvh - 10rem) * ${videoRatio}))`,
                    }
                  : undefined
              }
            >
              {item.kind === "video" ? (
                <>
                  <PostVideo
                    ref={attachVideoRef}
                    key={`${activeVideoKey ?? "video"}:${videoRetryKey}`}
                    src={videoUrl}
                    autoPlay
                    muted
                    loop
                    playsInline
                    onPlay={() => {
                      setIsPlaying(true);
                      setFailedVideoUrl(null);
                    }}
                    onPause={() => setIsPlaying(false)}
                    onLoadedMetadata={(event) => {
                      setFailedVideoUrl(null);
                      const { videoWidth, videoHeight } = event.currentTarget;
                      if (videoWidth && videoHeight)
                        setVideoShape({ url: normalizedUrl, ratio: videoWidth / videoHeight });
                    }}
                    onError={(event) => {
                      const failedSrc = event.currentTarget.currentSrc || event.currentTarget.src;
                      // A missing light copy auto-falls back to HD via useVideoSource.
                      if (isLightCopyUrl(failedSrc)) return;
                      setIsPlaying(false);
                      setFailedVideoUrl(videoUrl ?? normalizedUrl);
                    }}
                    className="absolute inset-0 h-full w-full rounded-xl object-contain bg-black"
                    aria-label="Video player"
                  >
                    <track kind="captions" />
                  </PostVideo>

                  {videoFailed ? (
                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-xl bg-black/75 p-4 text-center">
                      <p className="text-sm font-medium text-white">Video failed to load</p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFailedVideoUrl(null);
                          setVideoRetryKey((k) => k + 1);
                        }}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-brand-green-950"
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        Try again
                      </button>
                    </div>
                  ) : null}

                  {/* Poster overlay — fades in when paused */}
                  {normalizedPoster && (
                    <Image
                      src={normalizedPoster}
                      alt={`Video ${index + 1} cover`}
                      fill
                      className={cn(
                        "absolute inset-0 z-[2] rounded-xl object-contain bg-black transition-opacity duration-300 pointer-events-none",
                        isPlaying ? "opacity-0" : "opacity-100"
                      )}
                      sizes="100vw"
                    />
                  )}

                  {/* The shared sound button, top centre, as on every player. */}
                  <VideoSoundButton muted={isMuted} onToggle={toggleMute} />
                  {playback.canChoose ? <VideoQualityButton hd={playback.hd} /> : null}

                  {/* video controls overlay */}
                  <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePlay();
                      }}
                      className="rounded-full bg-black/60 p-2.5 text-white transition-colors hover:bg-black/80"
                      aria-label={isPlaying ? "Pause" : "Play"}
                    >
                      {isPlaying ? (
                        <Pause className="h-5 w-5" />
                      ) : (
                        <Play className="h-5 w-5 fill-white" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        enterFullscreen();
                      }}
                      className="rounded-full bg-black/60 p-2.5 text-white transition-colors hover:bg-black/80"
                      aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                    >
                      <Maximize2 className="h-5 w-5" />
                    </button>
                  </div>
                </>
              ) : (
                <Image
                  src={normalizedUrl}
                  alt={`Photo ${index + 1} of ${total}`}
                  fill
                  className="rounded-xl object-contain"
                  sizes="100vw"
                  priority
                  unoptimized
                  draggable={false}
                />
              )}
            </div>
          </div>

          {/* ---- thumbnail strip ---- */}
          {total > 1 && (
            <div className="flex justify-center gap-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 overflow-x-auto scrollbar-hide">
              {items.map((it, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goTo(i);
                  }}
                  className={cn(
                    "relative flex-shrink-0 h-12 w-12 rounded-lg overflow-hidden border-2 transition-all",
                    i === index
                      ? "border-white ring-2 ring-white/30 shadow-md"
                      : "border-transparent opacity-60 hover:opacity-100"
                  )}
                  aria-label={`Go to ${it.kind} ${i + 1}`}
                >
                  {it.kind === "video" ? (
                    <div className="flex h-full w-full items-center justify-center bg-black/80">
                      <Play className="h-4 w-4 fill-white text-white" />
                    </div>
                  ) : (
                    <Image
                      src={normalizeMediaUrl(it.url)}
                      alt=""
                      fill
                      className="bg-black object-contain"
                      sizes="48px"
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
