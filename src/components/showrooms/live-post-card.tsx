"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, BadgeCheck, MapPin, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { VideoCardPlayer } from "@/components/ui/video-card-player";
import { cn } from "@/lib/utils";
import { useHoverCapability } from "@/hooks/use-hover-capability";
import { useVideoMuteStore } from "@/stores/video-mute-store";
import type { CarouselItem } from "./showroom-card-carousel";

/** How long a photo post stays before the next one. */
const IMAGE_MS = 6_000;
/** A video moves on when it ends; this catches one that never loads or ends. */
const VIDEO_FALLBACK_MS = 45_000;

const AREA_LABELS: Record<CarouselItem["type"], string> = {
  listing: "Mzansi Market",
  business: "Mzansi Business",
  promotion: "Tourism & Events",
};

function isVideo(item: CarouselItem) {
  return item.mediaKind === "video";
}

function priceOf(item: CarouselItem) {
  if (item.type !== "listing" || typeof item.price !== "number" || item.price <= 0) return null;
  return `R${Math.round(item.price).toLocaleString("en-ZA").replace(/,/g, " ")}`;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

function prefersReducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION).matches;
}

/** True when the visitor asks for reduced motion; false on the server. */
function useReducedMotion() {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
}

/**
 * Which post is at the front, and the rules for moving on: a video to its
 * end, a photo for six seconds; held while hovered, focused, paused or off
 * screen; still with reduced motion.
 */
function useRotation(items: CarouselItem[], paused: boolean) {
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [visible, setVisible] = useState(true);
  const still = useReducedMotion();
  const frameRef = useRef<HTMLDivElement>(null);
  const count = items.length;
  const current = items[Math.min(index, Math.max(count - 1, 0))];

  const go = useCallback(
    (step: number) => setIndex((value) => (count > 0 ? (value + step + count) % count : 0)),
    [count]
  );
  const next = useCallback(() => go(1), [go]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry?.isIntersecting)),
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const video = current ? isVideo(current) : false;
  useEffect(() => {
    if (count < 2 || held || paused || !visible || still) return;
    const timer = window.setTimeout(next, video ? VIDEO_FALLBACK_MS : IMAGE_MS);
    return () => window.clearTimeout(timer);
  }, [index, count, held, paused, visible, still, video, next]);

  const holdHandlers = {
    onPointerEnter: (event: React.PointerEvent) => {
      if (event.pointerType === "mouse") setHeld(true);
    },
    onPointerLeave: () => setHeld(false),
    onFocus: () => setHeld(true),
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false);
    },
  };

  return { index, setIndex, go, next, current, count, held, frameRef, holdHandlers };
}

/** The front post's video element, inside the card frame. */
function frontVideo(frame: HTMLElement | null) {
  return frame?.querySelector("video") ?? null;
}

/**
 * Pause and sound buttons for the front video, in the card's top bar (the
 * player's own buttons would sit under the card's text). Sound follows the
 * site-wide setting the player already applies to its video. A paused video
 * stays paused even if the player tries to start it again (scrolled back
 * into view). On touch screens the player waits for a press and shows its own
 * play and pause button, so only sound is here.
 */
function VideoControls({
  frameRef,
  paused,
  onPausedChange,
}: {
  frameRef: React.RefObject<HTMLDivElement | null>;
  paused: boolean;
  onPausedChange: (paused: boolean) => void;
}) {
  const muted = useVideoMuteStore((state) => state.isMuted);
  const toggleMute = useVideoMuteStore((state) => state.toggleMute);
  const canHover = useHoverCapability();

  useEffect(() => {
    const el = frontVideo(frameRef.current);
    if (!paused || !el) return;
    el.pause();
    const keepPaused = () => el.pause();
    el.addEventListener("play", keepPaused);
    return () => el.removeEventListener("play", keepPaused);
  }, [frameRef, paused]);

  const button =
    "inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300";
  return (
    <div className="mt-2 flex justify-end gap-2">
      {canHover ? (
        <button
          type="button"
          className={button}
          aria-label={paused ? "Play video" : "Pause video"}
          onClick={() => {
            onPausedChange(!paused);
            // Start inside the press: browsers may refuse play() outside a gesture.
            if (paused)
              void frontVideo(frameRef.current)
                ?.play()
                .catch(() => {});
          }}
        >
          {paused ? (
            <Play aria-hidden="true" className="h-4 w-4 fill-white" />
          ) : (
            <Pause aria-hidden="true" className="h-4 w-4 fill-white" />
          )}
        </button>
      ) : null}
      <button
        type="button"
        className={button}
        aria-label={muted ? "Turn sound on" : "Turn sound off"}
        aria-pressed={!muted}
        onClick={() => {
          // Set it inside the press too: Safari may pause a video unmuted later.
          const el = frontVideo(frameRef.current);
          if (el) el.muted = !muted;
          toggleMute();
        }}
      >
        {muted ? (
          <VolumeX aria-hidden="true" className="h-4 w-4" />
        ) : (
          <Volume2 aria-hidden="true" className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}

/** The playing media of the front post; its controls are in the card's top bar. */
function FrontMedia({
  item,
  sizes,
  onEnded,
}: {
  item: CarouselItem;
  sizes: string;
  onEnded?: () => void;
}) {
  return (
    <div className="absolute inset-0 animate-in fade-in-0 duration-500 motion-reduce:animate-none">
      <VideoCardPlayer
        src={item.mediaUrl}
        isVideo={isVideo(item)}
        posterUrl={item.posterUrl}
        alt={item.title}
        sizes={sizes}
        className="absolute inset-0 h-full w-full"
        // A member's upload is shown whole: it fills the frame only when the crop is small.
        fitStrategy="smart"
        mode="ambient"
        muteControlVisibility="hidden"
        hoverScale={false}
        focalX={item.focalX}
        focalY={item.focalY}
        mediaWidth={item.mediaWidth}
        mediaHeight={item.mediaHeight}
        onEnded={onEnded}
        fallback={<div className="h-full w-full bg-brand-green-900" />}
      />
    </div>
  );
}

function Markers({
  items,
  index,
  onPick,
  onStep,
}: {
  items: CarouselItem[];
  index: number;
  onPick: (i: number) => void;
  /** Arrow keys on a marker move the posts one step. */
  onStep?: (step: number) => void;
}) {
  if (items.length < 2) return null;
  return (
    <div className="-mt-1 mb-1 flex gap-1" role="group" aria-label="Choose a post">
      {items.map((entry, i) => (
        <button
          key={entry.id}
          type="button"
          onClick={() => onPick(i)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") onStep?.(1);
            if (event.key === "ArrowLeft") onStep?.(-1);
          }}
          aria-label={`Show post ${i + 1} of ${items.length}: ${entry.title}`}
          aria-current={i === index ? "true" : undefined}
          className="group flex h-6 flex-1 items-center focus-visible:outline-none"
        >
          <span
            className={cn(
              "block h-1 w-full rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-brand-gold-300",
              i === index ? "bg-brand-gold-300" : "bg-white/40"
            )}
          />
        </button>
      ))}
    </div>
  );
}

function Details({ item, large }: { item: CarouselItem; large: boolean }) {
  const price = priceOf(item);
  return (
    <>
      {price ? (
        <p className="mb-1 inline-flex rounded-full bg-brand-gold-300 px-2 py-0.5 text-xs font-bold text-brand-green-950">
          {price}
        </p>
      ) : null}
      <p
        className={cn(
          "line-clamp-2 font-display font-bold leading-tight",
          large ? "text-lg" : "text-base"
        )}
      >
        {item.title}
      </p>
      {item.location ? (
        <p className="mt-0.5 flex max-w-full items-center gap-1 text-xs text-white/80">
          <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{item.location}</span>
        </p>
      ) : null}
    </>
  );
}

function ViewLink({ item, large }: { item: CarouselItem; large: boolean }) {
  return (
    <Link
      href={item.href}
      prefetch={false}
      className={cn(
        "mt-3 flex items-center justify-center gap-1.5 rounded-full bg-white text-sm font-semibold text-brand-green-900 transition-colors hover:bg-brand-gold-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300",
        large ? "h-11" : "h-10"
      )}
    >
      {item.type === "business" ? "View profile" : "View post"}
      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
    </Link>
  );
}

export interface LivePostCardProps {
  items: CarouselItem[];
  /** Overrides the area name shown at the top of the card. */
  label?: string;
  className?: string;
}

/** The advertise page's phone-shaped card: one post at a time. */
function LivePhoneCard({ items, label, className }: LivePostCardProps) {
  // The post the visitor paused; the next post plays again.
  const [pausedId, setPausedId] = useState<string | null>(null);
  const { index, setIndex, go, next, current, count, held, frameRef, holdHandlers } = useRotation(
    items,
    pausedId !== null
  );
  if (!current) return null;
  const paused = pausedId === current.id;
  const pick = (i: number) => {
    setPausedId(null);
    setIndex(i);
  };
  const step = (by: number) => {
    setPausedId(null);
    go(by);
  };
  return (
    <div
      className={cn("relative mx-auto w-full max-w-[19rem]", className)}
      data-testid="live-post-card-phone"
      {...holdHandlers}
    >
      <div
        ref={frameRef}
        className="relative aspect-[9/16] overflow-hidden rounded-[2rem] border-[6px] border-brand-green-950 bg-brand-green-950 shadow-2xl"
      >
        <FrontMedia
          key={current.id}
          item={current}
          sizes="304px"
          onEnded={count > 1 ? next : undefined}
        />
        <div className="absolute inset-x-0 top-0 z-[3] bg-gradient-to-b from-black/55 to-transparent px-3 pb-6 pt-3">
          <Markers items={items} index={index} onPick={pick} onStep={step} />
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-white">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/40 px-2.5 py-1">
              <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5 text-brand-gold-300" />
              ID reviewed
            </span>
            <span className="truncate rounded-full bg-black/40 px-2.5 py-1">
              {label ?? AREA_LABELS[current.type]}
            </span>
          </div>
          {isVideo(current) ? (
            <VideoControls
              key={current.id}
              frameRef={frameRef}
              paused={paused}
              onPausedChange={(value) => setPausedId(value ? current.id : null)}
            />
          ) : null}
        </div>
        <div
          className="absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/80 via-black/45 to-transparent px-4 pb-4 pt-16 text-white"
          aria-live={held ? "polite" : "off"}
        >
          <Details item={current} large />
          <ViewLink item={current} large />
        </div>
      </div>
    </div>
  );
}

/**
 * Real posts taking turns: a video plays to its end (muted unless the visitor
 * turns sound on), a photo stays six seconds, then the next post comes
 * forward. Hover, keyboard focus or the pause button holds it; reduced motion
 * keeps it still.
 */
export function LivePostCard(props: LivePostCardProps) {
  if (props.items.length === 0) return null;
  return <LivePhoneCard {...props} />;
}
