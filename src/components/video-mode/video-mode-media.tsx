"use client";

import { PostVideo } from "@/components/ui/post-video";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Loader2, Play, RotateCcw } from "lucide-react";
import { BrandShield } from "@/components/shared/brand-shield";
import { VideoViewTracker } from "@/components/ui/video-view-tracker";
import type { FeedMediaItem, FeedSlide } from "@/lib/feed/types";
import cloudflareImageLoader from "@/lib/image-loader";
import { cn } from "@/lib/utils";
import { useVideoSource, useVideoSourceHydrated } from "@/hooks/use-video-source";
import { isLightCopyUrl } from "@/lib/media/video-copies";
import { attachVideoResilience, releaseVideoElement } from "@/lib/media/video-element";
import { normalizeMediaUrl } from "@/lib/utils/media-url";
import { mediaTop } from "@/components/video-mode/letterbox";

/**
 * Full-screen (tall) pictures sit at the top of the screen, so the thin strip
 * left over is at the bottom for the action bar; other shapes stay centred
 * (mediaTop). Returns the style and a size callback.
 */
function usePinnedTop(image: string | null | undefined) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const read = () => setStage({ width: window.innerWidth, height: window.innerHeight });
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  // The photo or the video's cover image gives the size first (also when it
  // came from the cache before the page was ready), so a video's cover and
  // the photo under it line up; the video's own size replaces it once known.
  useEffect(() => {
    if (!image) return;
    const probe = new window.Image();
    probe.onload = () =>
      setSize((known) => known ?? { width: probe.naturalWidth, height: probe.naturalHeight });
    probe.src = image;
    return () => {
      probe.onload = null;
    };
  }, [image]);
  const top = size && stage ? mediaTop(stage.width, stage.height, size.width, size.height) : 0;
  // The middle of the picture, for the play button (null: the middle of the screen).
  const centre =
    size && stage
      ? top + (size.height * Math.min(stage.width / size.width, stage.height / size.height)) / 2
      : null;
  return {
    centre,
    style: {
      // Full-screen pictures are pinned to the top; every other shape stays centred.
      objectPosition: top > 0 ? "50% 50%" : "50% 0",
    },
    onSize: (width: number, height: number) => {
      if (width > 0 && height > 0) setSize({ width, height });
    },
  };
}

const RESUME_KEY = "vm:video:resume";

interface ResumePoint {
  post: string;
  media: number;
  time: number;
}

/** Where the last video stopped, so Back from a post's details continues it. */
function readResume(): ResumePoint | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(RESUME_KEY) ?? "null") as unknown;
    if (!value || typeof value !== "object") return null;
    const { post, media, time } = value as Record<string, unknown>;
    return typeof post === "string" && typeof media === "number" && typeof time === "number"
      ? { post, media, time }
      : null;
  } catch {
    return null;
  }
}

function writeResume(point: ResumePoint) {
  try {
    window.sessionStorage.setItem(RESUME_KEY, JSON.stringify(point));
  } catch {
    // Blocked storage: the video simply starts from the beginning next time.
  }
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: "change", listener: () => void) => void;
  removeEventListener?: (type: "change", listener: () => void) => void;
}

/** Data saver or a 2G connection: nothing plays until the visitor asks. ("3g" is common on usable SA connections.) */
export function useConstrainedNetwork(): boolean {
  const [constrained, setConstrained] = useState(false);
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: NetworkInformationLike })
      .connection;
    if (!connection) return;
    const update = () =>
      setConstrained(
        Boolean(connection.saveData) || ["slow-2g", "2g"].includes(connection.effectiveType ?? "")
      );
    update();
    connection.addEventListener?.("change", update);
    return () => connection.removeEventListener?.("change", update);
  }, []);
  return constrained;
}

/** Still image for a media item: the photo, or a video's poster. */
function stillOf(item: FeedMediaItem | undefined) {
  if (!item) return null;
  return item.kind === "photo" ? item.url : (item.poster ?? null);
}

/**
 * Full-screen still photo or video poster. Video mode is mobile-only, so we
 * intentionally skip Gaussian-blurred backdrop duplicates — blurring three
 * full-viewport images at once tanks mobile GPU frame rates during swipes.
 */
function Still({
  src,
  alt,
  priority,
  measured = false,
}: {
  src: string;
  alt: string;
  priority: boolean;
  /** The photo (or video cover) on screen: the viewer measures it to place the title under it. */
  measured?: boolean;
}) {
  const pinned = usePinnedTop(cloudflareImageLoader({ src: normalizeMediaUrl(src), width: 800 }));
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes="100vw"
      priority={priority}
      fetchPriority={priority ? "high" : undefined}
      className="object-contain object-top"
      style={pinned.style}
      data-vm-active-photo={measured ? "" : undefined}
      onLoad={(event) =>
        pinned.onSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
      }
    />
  );
}

function Fallback({ slide }: { slide: FeedSlide }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-brand-green-950 px-10 text-center">
      <div className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.09] invert" />
      <BrandShield className="relative h-12 w-12 text-brand-gold-300" aria-hidden="true" />
      <p className="relative text-sm text-white/70">{slide.title}</p>
    </div>
  );
}

/**
 * One post's media, filling the screen with its whole picture visible. Only
 * the post on screen mounts a <video>; the others show a still, so the phone
 * holds one decoder and downloads one video at a time.
 */
export function VideoModeMedia({
  slide,
  active,
  mediaIndex,
  muted,
  held,
  constrained,
  analytics,
  ignoreTap,
  controlsHidden = false,
  onPlayingChange,
  onUserPause,
  onSoundBlocked,
}: {
  slide: FeedSlide;
  active: boolean;
  mediaIndex: number;
  muted: boolean;
  /** A sheet, dialog or hidden tab: playback waits. */
  held: boolean;
  /** Data saver or a slow connection. */
  constrained: boolean;
  analytics: boolean;
  /** True when a press is used up: right after a swipe (the finger lifting is
   * not a tap), or when it only brought the hidden controls back. */
  ignoreTap: (fromPointer: boolean) => boolean;
  /** The controls are hidden: the first press of the video shows them. */
  controlsHidden?: boolean;
  /** The video on screen started or stopped (clean view hides the controls only while playing). */
  onPlayingChange: (playing: boolean) => void;
  /** The visitor paused to look: the post's details come back. */
  onUserPause: () => void;
  /** The browser refused sound without a fresh tap; playback carried on muted. */
  onSoundBlocked: () => void;
}) {
  const index = Math.min(mediaIndex, Math.max(0, slide.media.length - 1));
  const item = slide.media[index];
  const still = stillOf(item);
  const alt =
    slide.media.length > 1 ? `${slide.title}, ${index + 1} of ${slide.media.length}` : slide.title;

  if (!item) return <Fallback slide={slide} />;
  // Keep the still/poster mounted stably at the same tree position across
  // inactive -> active transitions so swiping onto a video never unmounts
  // the poster image or flashes black while the decoder starts.
  return (
    <div className="absolute inset-0 bg-black">
      {still ? (
        <Still
          src={still}
          alt={item.kind === "video" && active ? "" : alt}
          priority={active}
          measured={active}
        />
      ) : (
        <Fallback slide={slide} />
      )}
      {item.kind === "video" && !active ? (
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <Play className="h-14 w-14 fill-white/80 text-white/80 drop-shadow" />
        </span>
      ) : null}
      {item.kind === "video" && active ? (
        <VideoViewTracker
          targetId={slide.id}
          targetType={slide.targetType}
          surface={`video:${slide.vertical}`}
          enabled={analytics}
        >
          <ActiveVideo
            key={`${slide.key}:${index}`}
            slide={slide}
            item={item}
            index={index}
            muted={muted}
            held={held}
            constrained={constrained}
            ignoreTap={ignoreTap}
            controlsHidden={controlsHidden}
            onPlayingChange={onPlayingChange}
            onUserPause={onUserPause}
            onSoundBlocked={onSoundBlocked}
          />
        </VideoViewTracker>
      ) : null}
    </div>
  );
}

function ActiveVideo({
  slide,
  item,
  index,
  muted,
  held,
  constrained,
  ignoreTap,
  controlsHidden,
  onPlayingChange,
  onUserPause,
  onSoundBlocked,
}: {
  slide: FeedSlide;
  item: FeedMediaItem;
  index: number;
  muted: boolean;
  held: boolean;
  constrained: boolean;
  ignoreTap: (fromPointer: boolean) => boolean;
  controlsHidden: boolean;
  onPlayingChange: (playing: boolean) => void;
  onUserPause: () => void;
  onSoundBlocked: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // The light copy on slow mobile data, HD otherwise (the HD button is the viewer's).
  // Gate initial src on hydration so mobile devices do not briefly fetch HD before settling.
  const playback = useVideoSource(item.url);
  const playbackReady = useVideoSourceHydrated();
  const src = playbackReady || !playback.canChoose ? playback.src : undefined;
  // The latest callbacks, so new ones never restart playback.
  const report = useRef({ onPlayingChange, onSoundBlocked });
  useEffect(() => {
    report.current = { onPlayingChange, onSoundBlocked };
  });
  // Paused by the visitor; blocked by the browser; waiting for a tap on slow data.
  const pinned = usePinnedTop(
    item.poster ? cloudflareImageLoader({ src: normalizeMediaUrl(item.poster), width: 800 }) : null
  );
  const [paused, setPaused] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [started, setStarted] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const waitsForTap = constrained && !started;
  const shouldPlay = !held && !paused && !waitsForTap && !failed;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;
    if (!shouldPlay) {
      video.pause();
      return;
    }
    if (!video.paused) {
      return;
    }
    // Leaving the slide takes the file away (below); put it back if React keeps the element.
    if (!video.hasAttribute("src")) video.src = src;
    let cancelled = false;
    const notAllowed = (error: unknown) =>
      error instanceof DOMException && error.name === "NotAllowedError";
    video
      .play()
      .then(() => {
        if (!cancelled) setBlocked(false);
      })
      .catch((error: unknown) => {
        // AbortError: a pause won the race. NotAllowedError: the browser wants a tap first.
        if (cancelled || !notAllowed(error)) return;
        if (!video.muted) {
          // Sound needs a fresh tap on some phones (iOS): keep going muted rather than stopping.
          video.muted = true;
          report.current.onSoundBlocked();
          video.play().catch((retry: unknown) => {
            if (!cancelled && notAllowed(retry)) setBlocked(true);
          });
          return;
        }
        setBlocked(true);
      });
    return () => {
      cancelled = true;
    };
    // A new file (the HD choice, or HD when the light copy is missing) plays on.
  }, [shouldPlay, attempt, src]);

  const shouldPlayRef = useRef(shouldPlay);
  useEffect(() => {
    shouldPlayRef.current = shouldPlay;
  }, [shouldPlay]);

  // Report playing and paused (whatever the cause) so the viewer knows when to keep things clean.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () => {
      report.current.onPlayingChange(!video.paused);
      // The phone stopped it (a call, headphones, saving power), not the visitor:
      // show the play button, so one tap plays it again.
      setBlocked(video.paused && !video.ended && shouldPlayRef.current);
    };
    video.addEventListener("play", update);
    video.addEventListener("pause", update);
    return () => {
      video.removeEventListener("play", update);
      video.removeEventListener("pause", update);
      report.current.onPlayingChange(false);
    };
  }, [attempt]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  // Remember the position whenever playback stops (sheet, details, swipe away).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const save = () => {
      if (video.currentTime > 0.5) {
        writeResume({ post: slide.id, media: index, time: video.currentTime });
      }
    };
    video.addEventListener("pause", save);
    window.addEventListener("pagehide", save);
    return () => {
      save();
      video.removeEventListener("pause", save);
      window.removeEventListener("pagehide", save);
      // Free the slide's hardware decoder immediately on swipe-away or unmount.
      releaseVideoElement(video);
    };
  }, [slide.id, index, attempt]);

  // Shared buffering spinner (clears on playing/canplay/pause/ended/error) + stall recovery.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    return attachVideoResilience(video, setBuffering);
  }, [attempt, src]);

  function toggle(fromPointer: boolean) {
    if (ignoreTap(fromPointer)) return;
    if (failed) return;
    if (waitsForTap || blocked) {
      setStarted(true);
      setPaused(false);
      setBlocked(false);
      // Called inside the tap so the browser accepts it as the visitor's choice.
      void videoRef.current?.play().catch(() => setBlocked(true));
      return;
    }
    if (!paused) onUserPause();
    setPaused(!paused);
  }

  const showPlay = !failed && (paused || blocked || waitsForTap);
  // While the controls are hidden, the first press only shows them (useAutoHide).
  const showsControls = controlsHidden && !showPlay;
  const normalizedPoster = item.poster ? normalizeMediaUrl(item.poster) : undefined;
  // Match the 800 px WebP variant requested by <Image> so the browser reuses
  // one cached poster instead of downloading the unresized original as well.
  const nativePoster = normalizedPoster?.startsWith("/api/media/serve/")
    ? cloudflareImageLoader({ src: normalizedPoster, width: 800 })
    : normalizedPoster;

  return (
    <div className="absolute inset-0" data-video-mode-player="">
      <PostVideo
        key={attempt}
        ref={videoRef}
        src={src}
        poster={nativePoster}
        className="absolute inset-0 h-full w-full object-contain object-top"
        style={pinned.style}
        data-vm-active-video
        playsInline
        muted={muted}
        loop
        preload={!src || constrained ? "none" : "auto"}
        disablePictureInPicture
        disableRemotePlayback
        aria-label={`${slide.title} video`}
        onLoadedMetadata={(event) => {
          const resume = readResume();
          const video = event.currentTarget;
          pinned.onSize(video.videoWidth, video.videoHeight);
          if (
            resume &&
            resume.post === slide.id &&
            resume.media === index &&
            resume.time < video.duration - 1
          ) {
            video.currentTime = resume.time;
          }
        }}
        onError={(event) => {
          // A missing light copy switches to HD by itself (useVideoSource).
          if (!isLightCopyUrl(event.currentTarget.currentSrc || event.currentTarget.src))
            setFailed(true);
        }}
      />
      <button
        type="button"
        // A finger or mouse gives a click count; a keyboard or screen reader press gives 0.
        onClick={(event) => toggle(event.detail > 0)}
        className="absolute inset-0 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-gold-300"
        aria-label={showsControls ? "Show controls" : showPlay ? "Play video" : "Pause video"}
        aria-pressed={showsControls ? undefined : !showPlay}
      >
        {showPlay || buffering ? (
          <span
            className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            style={pinned.centre !== null ? { top: pinned.centre } : undefined}
          >
            {showPlay ? (
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/45">
                <Play
                  className="h-8 w-8 translate-x-0.5 fill-white text-white"
                  aria-hidden="true"
                />
              </span>
            ) : (
              <Loader2 className="h-10 w-10 animate-spin text-white/80" aria-hidden="true" />
            )}
          </span>
        ) : null}
      </button>
      {failed ? (
        <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 flex-col items-center gap-3 px-10 text-center">
          <p className="rounded-xl bg-black/60 px-4 py-2 text-sm text-white">
            This video could not play.
          </p>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
            className={cn(
              "flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-brand-green-950",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300"
            )}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : null}
    </div>
  );
}
