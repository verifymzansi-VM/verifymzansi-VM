"use client";

import { feedSourceAttribute } from "@/lib/feed/session";
import { trackCommercialEvents } from "@/lib/analytics/commercial-events";
import {
  ShowroomSectionShell as SectionShell,
  getBackgroundOverlayClasses,
  type ShowroomDecorativeBackground,
} from "./showroom-section-shell";
export type { ShowroomDecorativeBackground } from "./showroom-section-shell";
import { createSpringValue } from "./spring-value";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useAutoplayPolicy } from "@/contexts/autoplay-policy-context";
import { PosterCardShell } from "@/components/listings/poster-card-shell";
import { isVideoUrl } from "@/components/ui/video-card-player";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── Types ─────────────────────────────────────────────────── */

export interface CarouselItem {
  id: string;
  type: "listing" | "business" | "promotion";
  href: string;
  title: string;
  description?: string;
  location?: string;
  mediaUrl?: string;
  /** Photo or video, from the stored media; without it the file name decides. */
  mediaKind?: "image" | "video";
  posterUrl?: string;
  logoUrl?: string;
  price?: number | null;
  eyebrow?: string | null;
  statusLabel?: string | null;
  statusClassName?: string;
  focalX?: number | null;
  focalY?: number | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
}

export interface ShowroomCardCarouselProps {
  items: CarouselItem[];
  /** How long image-only cards stay visible (default: 6 000 ms). */
  imageDisplayMs?: number;
  /** Safety timeout for video cards in case the video fails to load (default: 45 000 ms). */
  videoFallbackMs?: number;
  className?: string;
  /** Fallback title when items is empty */
  emptyTitle?: string;
  /** Fallback description when items is empty */
  emptyDescription?: string;
  /** Optional decorative photo background for market pages. */
  background?: ShowroomDecorativeBackground;
  /**
   * Which showroom this is, for fair-rotation exposure and view reporting:
   * "showroom:home", "showroom:business", "showroom:market", "showroom:tourism".
   */
  surface?: string;
  /**
   * Most cards shown on each side of the front card. Left out, the screen
   * width decides (1 on phones, 2 on tablets, 3 on desktop), as on the home page.
   */
  sideCards?: number;
  /** Told which post is at the front each time it changes. */
  onActiveItemChange?: (item: CarouselItem | undefined) => void;
  /**
   * Desktop-only content on the left (the home welcome). The cards keep their
   * size and move into the right part, with two side cards each way.
   */
  desktopAside?: ReactNode;
  /**
   * Preload the active card's image at high priority (default true). Set false
   * when the carousel sits inside a desktop-only container (`hidden lg:block`)
   * so phones do not waste bandwidth preloading hidden images.
   */
  prioritizeActiveImage?: boolean;
}

/* ── Constants ─────────────────────────────────────────────── */

const IMAGE_DISPLAY_MS = 6_000;
const VIDEO_FALLBACK_MS = 45_000;
const SWIPE_THRESHOLD = 50;
const VELOCITY_THRESHOLD = 0.4; // px/ms — fast flick triggers swipe below distance threshold
const FLICK_DISTANCE_THRESHOLD = 32;
const DRAG_CLICK_THRESHOLD = 12; // px — tolerate small finger jitter so taps still open the active card
const DRAG_PROGRESS_DISTANCE = 150; // Fallback before card measurement.
const VISIBILITY_THRESHOLD = 0.25;
const DRAG_SUPPRESSION_RESET_MS = 160;
const DESKTOP_SHOWROOM_ITEM_LIMIT = 15;
/**
 * A showroom appearance is counted only for the front card, after it has been
 * in place for 1 continuous second with at least half the showroom on screen
 * and the tab visible (MRC/IAB viewable display standard). Side cards are
 * small, partly covered posters, so they are not counted.
 */
const APPEARANCE_DWELL_MS = 1_000;
const APPEARANCE_VISIBLE_RATIO = 0.5;

const CARD_W = "showroom-card-frame";
const SECTION_SPACING = "showroom-viewport";
function isVideoItem(item: CarouselItem | undefined): boolean {
  if (!item) return false;
  return item.mediaKind ? item.mediaKind === "video" : isVideoUrl(item.mediaUrl);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}

// Share geometry between server-rendered CSS and interactive animation.
// CSS selects the initial responsive frame before hydration measures the viewport.
function getSlideFrame(
  index: number,
  position: number,
  count: number,
  width: number,
  sideCards?: number,
  split = false
) {
  const maxDepth = sideCards ?? (width < 768 ? 1 : width < 1024 ? 2 : split ? 2 : 3);
  const xStops = [0, width < 768 ? 23 : 39, 72, 106, 140];
  const scales = [1, width < 1024 ? 0.91 : 0.86, 0.72, 0.55, 0.45];
  const yStops = [0, width >= 1024 ? -8 : 0, 8, 16, 20];
  let offset = index - position;
  if (count > 1) offset = ((((offset + count / 2) % count) + count) % count) - count / 2;
  const depth = Math.abs(offset);
  const stop = Math.min(Math.floor(depth), 3);
  const fraction = clamp(depth - stop, 0, 1);
  const x = lerp(xStops[stop], xStops[stop + 1], fraction) * Math.sign(offset);
  const scale = lerp(scales[stop], scales[stop + 1], fraction);
  const y = lerp(yStops[stop], yStops[stop + 1], fraction);
  // Hide a looping card before it changes sides behind the stack.
  const fadeEdge = count === 2 ? 1.45 : Math.min(maxDepth + 1, count / 2);
  const opacity = count <= 1 ? 1 : clamp((fadeEdge - depth) / Math.min(0.45, fadeEdge), 0, 1);
  return {
    // translate3d keeps every frame on the compositor, so swipes do not repaint the cards.
    transform: `translate3d(calc(-50% + ${x}%), ${y}px, 0) scale(${scale})`,
    opacity: String(opacity),
    zIndex: String(Math.round(100 - depth * 20)),
    pointerEvents: depth < 1.1 && opacity > 0.1 ? "auto" : "none",
    visibility: opacity > 0 ? "visible" : "hidden",
  };
}

function getInitialSlideStyle(
  index: number,
  count: number,
  sideCards?: number,
  split = false
): CSSProperties {
  const style: Record<string, string> = {};
  for (const [breakpoint, width] of [
    ["mobile", 0],
    ["tablet", 768],
    ["desktop", 1024],
  ] as const) {
    const frame = getSlideFrame(index, 0, count, width, sideCards, split);
    style[`--slide-${breakpoint}-transform`] = frame.transform;
    style[`--slide-${breakpoint}-opacity`] = frame.opacity;
    style[`--slide-${breakpoint}-visibility`] = frame.visibility;
    style[`--slide-${breakpoint}-pointer-events`] = frame.pointerEvents;
    style["--slide-z-index"] = frame.zIndex;
  }
  return style as CSSProperties;
}

/* ── Arrow controls ───────────────────────────────────────── */

/** The round glass button used by the arrows. */
const CONTROL_BUTTON_CLASSES = cn(
  // Above every card: a slide's own z-index goes up to 100.
  "absolute z-[110] h-11 w-11 items-center justify-center rounded-full",
  "border border-slate-900/10 bg-white/75 text-slate-800 shadow-[0_10px_30px_-12px_rgba(15,23,42,0.35)] backdrop-blur-md",
  "transition-all duration-200 hover:scale-105 hover:bg-white active:scale-95",
  "dark:border-white/15 dark:bg-slate-950/60 dark:text-white dark:hover:bg-slate-950/80",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/40"
);

/** True when the element got focus from the keyboard rather than a mouse click. */
function hasKeyboardFocus(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}

function ShowroomArrowButton({
  direction,
  onClick,
  onFocus,
  onBlur,
  split = false,
}: {
  direction: "prev" | "next";
  split?: boolean;
  onClick: () => void;
  onFocus?: (event: ReactFocusEvent<HTMLButtonElement>) => void;
  onBlur?: (event: ReactFocusEvent<HTMLButtonElement>) => void;
}) {
  const isPrev = direction === "prev";
  return (
    <button
      type="button"
      data-carousel-control="true"
      onClick={onClick}
      onFocus={onFocus}
      onBlur={onBlur}
      aria-label={isPrev ? "Previous slide" : "Next slide"}
      className={cn(
        CONTROL_BUTTON_CLASSES,
        "top-1/2 hidden -translate-y-1/2 lg:flex",
        isPrev
          ? split
            ? "left-[calc(42%+1rem)] xl:left-[calc(42%+2rem)]"
            : "left-4 xl:left-10"
          : "right-4 xl:right-10"
      )}
    >
      {isPrev ? <ChevronLeft className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
    </button>
  );
}

/* ── SA flag section wrapper ───────────────────────────────── */

/* ── Component ─────────────────────────────────────────────── */

const SHOWROOM_TABLES = {
  listing: "listings",
  business: "businesses",
  promotion: "promotions",
} as const;

/** What the post viewer's top bar calls the list a showroom card came from. */
const SHOWROOM_LABELS: Record<string, string> = {
  "showroom:home": "Home showroom",
  "showroom:market": "Mzansi Market showroom",
  "showroom:business": "Mzansi Business showroom",
  "showroom:tourism": "Tourism & Events showroom",
};

export function ShowroomCardCarousel({
  items,
  imageDisplayMs = IMAGE_DISPLAY_MS,
  videoFallbackMs = VIDEO_FALLBACK_MS,
  className,
  emptyTitle = "Welcome to VerifyMzansi",
  emptyDescription = "Explore business profiles, listings, tourism, and events.",
  background,
  surface = "showroom",
  sideCards,
  onActiveItemChange,
  desktopAside,
  prioritizeActiveImage = true,
}: ShowroomCardCarouselProps) {
  const split = Boolean(desktopAside);
  const carouselItems = items.slice(0, DESKTOP_SHOWROOM_ITEM_LIMIT);
  const [activeIndex, setActiveIndex] = useState(0);
  const reducedMotion = useReducedMotion();
  // Pages can disable autoplay (e.g. on mobile browsers) — the carousel then
  // only advances via explicit user interaction (swipe, arrows, keyboard).
  const { disableAutoplay } = useAutoplayPolicy();
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Once the visitor has swiped, clicked, used a key or an arrow, or played a
  // card video, the showroom stops moving by itself for the rest of the visit.
  const [interacted, setInteracted] = useState(false);
  const pausedRef = useRef(false);
  // Hovering or focusing the showroom holds it still (WCAG 2.2.2 pause on hover/focus).
  const holdRef = useRef(false);
  // Focus on the slides (or keyboard focus on the arrows) holds the showroom,
  // so its moves are then the visitor's own and are announced.
  const [focusHeld, setFocusHeld] = useState(false);
  const focusHeldRef = useRef(false);
  const [isVisible, setIsVisible] = useState(false);
  const [isHalfVisible, setIsHalfVisible] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(false);

  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setIsCompactViewport(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  /* ── Drag / pointer state ──────────────────────────────── */
  const [isDragging, setIsDragging] = useState(false);
  // A single continuous position drives the whole stack, including release animations.
  // The spring value updates transforms without rerendering the video cards on every move.
  const [position] = useState(() => createSpringValue(0));
  const dragBaseRef = useRef(0);
  const dragDistanceRef = useRef(DRAG_PROGRESS_DISTANCE);
  const releaseSampleRef = useRef({ x: 0, time: 0, velocity: 0 });
  const settle = useCallback(
    (target: number, velocity = 0) => {
      position.stop();
      if (reducedMotion) position.set(target);
      else
        // Carry the finger's speed into the spring so a flick glides on instead of
        // stopping and restarting, and settle without bounce.
        position.springTo(target, {
          stiffness: 260,
          damping: 32,
          mass: 1,
          velocity,
          restDelta: 0.001,
          restSpeed: 0.01,
        });
    },
    [position, reducedMotion]
  );
  const setDragDelta = useCallback(
    (delta: number) => {
      position.stop();
      position.set(dragBaseRef.current - clamp(delta / dragDistanceRef.current, -1, 1));
    },
    [position]
  );
  const dragStartXRef = useRef(0);
  const dragStartYRef = useRef(0);
  const didDragRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const activeInputModeRef = useRef<"pointer" | "mouse" | null>(null);
  const dragResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coverflowRef = useRef<HTMLDivElement | null>(null);

  const count = carouselItems.length;
  const normalizedActiveIndex = count <= 0 ? 0 : ((activeIndex % count) + count) % count;

  /* ── Navigation helpers ────────────────────────────────── */

  const goTo = useCallback(
    (index: number, velocity?: number) => {
      if (count <= 1) return;
      let distance = index - normalizedActiveIndex;
      if (distance > count / 2) distance -= count;
      if (distance < -count / 2) distance += count;
      const target = activeIndex + distance;
      setActiveIndex(target);
      settle(target, velocity);
    },
    [count, normalizedActiveIndex, activeIndex, settle]
  );

  const next = useCallback(() => goTo(normalizedActiveIndex + 1), [goTo, normalizedActiveIndex]);
  const prev = useCallback(() => goTo(normalizedActiveIndex - 1), [goTo, normalizedActiveIndex]);

  /* ── Interaction pause ─────────────────────────────────── */

  const pauseAutoSwipe = useCallback(() => {
    pausedRef.current = true;
    setInteracted(true);
  }, []);

  const releasePointerCapture = useCallback((element: HTMLElement | null, pointerId: number) => {
    try {
      if (element?.hasPointerCapture(pointerId)) {
        element.releasePointerCapture(pointerId);
      }
    } catch {
      /* noop */
    }
  }, []);

  const queueDragReset = useCallback(() => {
    if (dragResetTimeoutRef.current) clearTimeout(dragResetTimeoutRef.current);
    dragResetTimeoutRef.current = setTimeout(() => {
      didDragRef.current = false;
      const carouselLinks = coverflowRef.current?.querySelectorAll<HTMLElement>(
        '[data-carousel-link="true"]'
      );
      carouselLinks?.forEach((link) => {
        link.style.pointerEvents = "";
      });
      dragResetTimeoutRef.current = null;
    }, DRAG_SUPPRESSION_RESET_MS);
  }, []);

  const setCarouselLinkInteractivity = useCallback((enabled: boolean) => {
    const carouselLinks = coverflowRef.current?.querySelectorAll<HTMLElement>(
      '[data-carousel-link="true"]'
    );
    carouselLinks?.forEach((link) => {
      link.style.pointerEvents = enabled ? "" : "none";
    });
  }, []);

  /* ── Pointer drag (unified mouse + touch) ──────────────── */

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (count <= 1 || e.button !== 0 || target?.closest('[data-carousel-control="true"]')) {
        return;
      }

      const startedOnCarouselLink = Boolean(target?.closest('[data-carousel-link="true"]'));

      if (e.pointerType === "mouse" && !startedOnCarouselLink) {
        e.preventDefault();
      }

      if (dragResetTimeoutRef.current) {
        clearTimeout(dragResetTimeoutRef.current);
        dragResetTimeoutRef.current = null;
      }

      if (activeInputModeRef.current !== null) {
        return;
      }

      activePointerIdRef.current = e.pointerId;
      activeInputModeRef.current = "pointer";
      dragStartXRef.current = e.clientX;
      dragStartYRef.current = e.clientY;
      didDragRef.current = false;
      position.stop();
      dragBaseRef.current = position.get();
      const width =
        coverflowRef.current?.querySelector<HTMLElement>('[data-showroom-layer="active"]')
          ?.offsetWidth ?? 0;
      dragDistanceRef.current = width
        ? width * (window.innerWidth < 768 ? 0.23 : 0.39)
        : DRAG_PROGRESS_DISTANCE;
      releaseSampleRef.current = { x: e.clientX, time: Date.now(), velocity: 0 };
      setCarouselLinkInteractivity(true);
      pauseAutoSwipe();
      setIsDragging(true);

      if (e.pointerType !== "mouse") {
        try {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        } catch {
          /* noop */
        }
      }
    },
    [pauseAutoSwipe, setCarouselLinkInteractivity, position, count]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (count <= 1 || target?.closest('[data-carousel-control="true"]') || e.button !== 0) {
        return;
      }

      const startedOnCarouselLink = Boolean(target?.closest('[data-carousel-link="true"]'));
      if (!startedOnCarouselLink) {
        e.preventDefault();
      }

      if (dragResetTimeoutRef.current) {
        clearTimeout(dragResetTimeoutRef.current);
        dragResetTimeoutRef.current = null;
      }

      if (activeInputModeRef.current !== null) {
        return;
      }

      activePointerIdRef.current = null;
      activeInputModeRef.current = "mouse";
      dragStartXRef.current = e.clientX;
      dragStartYRef.current = e.clientY;
      didDragRef.current = false;
      position.stop();
      dragBaseRef.current = position.get();
      const width =
        coverflowRef.current?.querySelector<HTMLElement>('[data-showroom-layer="active"]')
          ?.offsetWidth ?? 0;
      dragDistanceRef.current = width
        ? width * (window.innerWidth < 768 ? 0.23 : 0.39)
        : DRAG_PROGRESS_DISTANCE;
      releaseSampleRef.current = { x: e.clientX, time: Date.now(), velocity: 0 };
      setCarouselLinkInteractivity(true);
      pauseAutoSwipe();
      setIsDragging(true);
    },
    [pauseAutoSwipe, setCarouselLinkInteractivity, position, count]
  );

  const clearActiveDrag = useCallback(
    (
      currentTarget: HTMLElement | null,
      pointerId?: number,
      options?: {
        preserveDragFlag?: boolean;
      }
    ) => {
      const activeMode = activeInputModeRef.current;
      activeInputModeRef.current = null;
      activePointerIdRef.current = null;
      if (activeMode === "pointer" && typeof pointerId === "number") {
        releasePointerCapture(currentTarget, pointerId);
      }
      setIsDragging(false);
      if (!options?.preserveDragFlag) {
        didDragRef.current = false;
        setCarouselLinkInteractivity(true);
      }
    },
    [releasePointerCapture, setCarouselLinkInteractivity]
  );

  const completeDrag = useCallback(
    (clientX: number, pointerId?: number) => {
      const rawDelta = clientX - dragStartXRef.current;
      const sample = releaseSampleRef.current;
      const releaseVelocity = Date.now() - sample.time < 100 ? sample.velocity : 0;
      const absVelocity = Math.abs(releaseVelocity);
      const shouldSuppressClick = didDragRef.current;

      clearActiveDrag(coverflowRef.current, pointerId, { preserveDragFlag: shouldSuppressClick });

      const distance = Math.abs(rawDelta);
      const shouldSwipe =
        distance >= SWIPE_THRESHOLD ||
        (distance >= FLICK_DISTANCE_THRESHOLD && absVelocity >= VELOCITY_THRESHOLD);

      if (shouldSwipe) {
        // Advance one card per swipe so users always move through the displayed sequence.
        const direction = rawDelta > 0 ? -1 : 1;
        pauseAutoSwipe();
        // px/ms of finger travel -> slides per second, matching the drag mapping.
        const slideVelocity = clamp((-releaseVelocity * 1000) / dragDistanceRef.current, -8, 8);
        goTo(normalizedActiveIndex + direction, slideVelocity);
      } else {
        settle(activeIndex);
      }

      if (shouldSuppressClick) {
        queueDragReset();
      }
    },
    [
      clearActiveDrag,
      activeIndex,
      normalizedActiveIndex,
      pauseAutoSwipe,
      goTo,
      queueDragReset,
      settle,
    ]
  );

  const cancelDrag = useCallback(
    (pointerId?: number) => {
      const shouldSuppressClick = didDragRef.current;
      clearActiveDrag(coverflowRef.current, pointerId, { preserveDragFlag: shouldSuppressClick });
      settle(activeIndex);
      if (shouldSuppressClick) {
        queueDragReset();
      }
    },
    [clearActiveDrag, queueDragReset, settle, activeIndex]
  );

  useEffect(() => {
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (
        activeInputModeRef.current !== "pointer" ||
        activePointerIdRef.current !== event.pointerId
      ) {
        return;
      }
      const delta = event.clientX - dragStartXRef.current;
      // Yield vertical gestures before moving cards or suppressing their links.
      // A diagonal page scroll must not animate the stack under the finger.
      if (event.pointerType === "touch" && !didDragRef.current) {
        const verticalDelta = Math.abs(event.clientY - dragStartYRef.current);
        if (verticalDelta > DRAG_CLICK_THRESHOLD && verticalDelta > Math.abs(delta)) {
          cancelDrag(event.pointerId);
          return;
        }
        if (Math.abs(delta) <= DRAG_CLICK_THRESHOLD) return;
      }
      if (Math.abs(delta) > DRAG_CLICK_THRESHOLD) {
        if (!didDragRef.current) {
          setCarouselLinkInteractivity(false);
        }
        didDragRef.current = true;
      }
      const now = Date.now();
      const previous = releaseSampleRef.current;
      if (now > previous.time)
        releaseSampleRef.current = {
          x: event.clientX,
          time: now,
          velocity: (event.clientX - previous.x) / (now - previous.time),
        };
      setDragDelta(delta);
    };

    const handleWindowPointerUp = (event: PointerEvent) => {
      if (
        activeInputModeRef.current !== "pointer" ||
        activePointerIdRef.current !== event.pointerId
      ) {
        return;
      }
      completeDrag(event.clientX, event.pointerId);
    };

    const handleWindowPointerCancel = (event: PointerEvent) => {
      if (
        activeInputModeRef.current !== "pointer" ||
        activePointerIdRef.current !== event.pointerId
      ) {
        return;
      }
      cancelDrag(event.pointerId);
    };

    const handleWindowMouseMove = (event: MouseEvent) => {
      if (activeInputModeRef.current !== "mouse") return;
      const delta = event.clientX - dragStartXRef.current;
      if (Math.abs(delta) > DRAG_CLICK_THRESHOLD) {
        if (!didDragRef.current) {
          setCarouselLinkInteractivity(false);
        }
        didDragRef.current = true;
      }
      const now = Date.now();
      const previous = releaseSampleRef.current;
      if (now > previous.time)
        releaseSampleRef.current = {
          x: event.clientX,
          time: now,
          velocity: (event.clientX - previous.x) / (now - previous.time),
        };
      setDragDelta(delta);
    };

    const handleWindowMouseUp = (event: MouseEvent) => {
      if (activeInputModeRef.current !== "mouse") return;
      completeDrag(event.clientX);
    };

    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);

    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
    };
  }, [cancelDrag, completeDrag, setCarouselLinkInteractivity, setDragDelta]);

  const handlePointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (activeInputModeRef.current !== "pointer" || activePointerIdRef.current !== e.pointerId) {
        return;
      }
      cancelDrag(e.pointerId);
    },
    [cancelDrag]
  );

  const handleLostPointerCapture = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (activeInputModeRef.current !== "pointer" || activePointerIdRef.current !== e.pointerId) {
        return;
      }
      const shouldSuppressClick = didDragRef.current;
      activeInputModeRef.current = null;
      activePointerIdRef.current = null;
      setIsDragging(false);
      settle(activeIndex);
      if (!shouldSuppressClick) {
        didDragRef.current = false;
        return;
      }
      queueDragReset();
    },
    [queueDragReset, settle, activeIndex]
  );

  const handleClickCapture = useCallback(
    (e: React.MouseEvent) => {
      // Pressing play or pause on a card's video is the visitor taking over.
      const button = (e.target as Element | null)?.closest?.("button");
      if (button && /^(play|pause)\b/i.test(button.getAttribute("aria-label") ?? ""))
        pauseAutoSwipe();
      if (didDragRef.current) {
        e.preventDefault();
        e.stopPropagation();
        if (dragResetTimeoutRef.current) {
          clearTimeout(dragResetTimeoutRef.current);
          dragResetTimeoutRef.current = null;
        }
        didDragRef.current = false;
        setCarouselLinkInteractivity(true);
      }
    },
    [setCarouselLinkInteractivity, pauseAutoSwipe]
  );

  useEffect(() => {
    const el = coverflowRef.current;
    if (!el) return;

    const handleNativeClickCapture = (event: MouseEvent) => {
      if (!didDragRef.current) return;

      event.preventDefault();
      event.stopPropagation();

      if (dragResetTimeoutRef.current) {
        clearTimeout(dragResetTimeoutRef.current);
        dragResetTimeoutRef.current = null;
      }

      didDragRef.current = false;
      setCarouselLinkInteractivity(true);
    };

    el.addEventListener("click", handleNativeClickCapture, true);
    return () => {
      el.removeEventListener("click", handleNativeClickCapture, true);
    };
  }, [setCarouselLinkInteractivity]);

  /* ── Keyboard ──────────────────────────────────────────── */

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        pauseAutoSwipe();
        prev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        pauseAutoSwipe();
        next();
      }
    },
    [next, prev, pauseAutoSwipe]
  );

  /* ── Visibility gating (IntersectionObserver) ──────────── */

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting && entry.intersectionRatio >= VISIBILITY_THRESHOLD);
        setIsHalfVisible(
          entry.isIntersecting && entry.intersectionRatio >= APPEARANCE_VISIBLE_RATIO
        );
      },
      { threshold: [VISIBILITY_THRESHOLD, APPEARANCE_VISIBLE_RATIO] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /* ── Viewable showroom appearances ─────────────────────── */

  const frontItem = count > 0 ? carouselItems[normalizedActiveIndex] : undefined;
  const frontTable = frontItem ? SHOWROOM_TABLES[frontItem.type] : undefined;
  const frontId = frontItem?.id;
  // Each card's appearance is sent once per page load: autoplay brings the
  // same cards round again, and the fair showroom counts a turn per visit.
  const sentAppearancesRef = useRef(new Set<string>());
  useEffect(() => {
    if (!frontId || !frontTable || !isHalfVisible) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      if (timer || document.visibilityState === "hidden") return;
      timer = setTimeout(() => {
        if (sentAppearancesRef.current.has(frontId)) return;
        sentAppearancesRef.current.add(frontId);
        trackCommercialEvents([
          { table: frontTable, id: frontId, type: "showroom_appearance", surface },
        ]);
      }, APPEARANCE_DWELL_MS);
    };
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "hidden" ? stop() : start());
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [frontId, frontTable, isHalfVisible, surface]);

  /* ── Auto-swipe timer ──────────────────────────────────── */

  const nextRef = useRef(next);
  useEffect(() => {
    nextRef.current = next;
  }, [next]);

  const videoEndedRef = useRef(false);

  /** Moves on after a video; false when the front card stays, so it plays again. */
  const handleVideoEnded = useCallback(() => {
    if (
      count <= 1 ||
      pausedRef.current ||
      holdRef.current ||
      activeInputModeRef.current ||
      disableAutoplay
    )
      return false;
    videoEndedRef.current = true;
    nextRef.current();
    return true;
  }, [count, disableAutoplay]);

  const displayIndex = normalizedActiveIndex;
  const activeIsVideo = isVideoItem(carouselItems[displayIndex]);
  const activeItem = carouselItems[displayIndex];
  useEffect(() => {
    onActiveItemChange?.(activeItem);
  }, [onActiveItemChange, activeItem]);

  useEffect(() => {
    videoEndedRef.current = false;
  }, [displayIndex]);

  // The showroom moves by itself only with a mouse-like pointer and motion allowed.
  const autoplayAvailable = count > 1 && !reducedMotion && !disableAutoplay;
  const rotating = autoplayAvailable && !interacted && !focusHeld;

  const holdForFocus = useCallback(() => {
    holdRef.current = true;
    focusHeldRef.current = true;
    setFocusHeld(true);
  }, []);

  const holdForArrowFocus = useCallback(
    (event: ReactFocusEvent<HTMLButtonElement>) => {
      if (hasKeyboardFocus(event.currentTarget)) holdForFocus();
    },
    [holdForFocus]
  );

  const releaseFocusHold = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    // Moving between slides keeps the hold; a keyboard move to an arrow
    // takes it again in that arrow's focus handler.
    if (!focusHeldRef.current) return;
    if (coverflowRef.current?.contains(event.relatedTarget as Node | null)) return;
    holdRef.current = false;
    focusHeldRef.current = false;
    setFocusHeld(false);
  }, []);

  useEffect(() => {
    if (!autoplayAvailable || interacted || focusHeld || !isVisible) return;

    // For video cards, set a safety fallback timeout only.
    // The primary advance is triggered by the video's onEnded callback.
    const delayMs = activeIsVideo ? videoFallbackMs : imageDisplayMs;

    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      id = setTimeout(() => {
        if (pausedRef.current || videoEndedRef.current) return;
        // Held by hover, focus or a drag in progress: look again after another
        // full turn rather than leaving the showroom stuck once the hold ends.
        if (holdRef.current || activeInputModeRef.current) arm();
        else nextRef.current();
      }, delayMs);
    };
    arm();
    return () => clearTimeout(id);
  }, [
    displayIndex,
    activeIsVideo,
    imageDisplayMs,
    videoFallbackMs,
    isVisible,
    autoplayAvailable,
    interacted,
    focusHeld,
  ]);

  /* ── Cleanup ───────────────────────────────────────────── */

  useEffect(() => {
    return () => {
      if (dragResetTimeoutRef.current) clearTimeout(dragResetTimeoutRef.current);
    };
  }, []);

  /* ── Render helpers ────────────────────────────────────── */

  function signedOffset(i: number): number {
    const raw = i - displayIndex;
    if (count <= 1) return 0;
    const half = count / 2;
    if (raw > half) return raw - count;
    if (raw < -half) return raw + count;
    return raw;
  }

  useLayoutEffect(() => {
    const cards = Array.from(
      coverflowRef.current?.querySelectorAll<HTMLElement>("[data-showroom-index]") ?? []
    );
    // Remember what each card last received so a frame only writes styles that changed.
    const painted = new Map<HTMLElement, Record<string, string>>();
    let viewportWidth = window.innerWidth;
    const paint = () => {
      const current = position.get();
      for (const card of cards) {
        const frame = getSlideFrame(
          Number(card.dataset.showroomIndex),
          current,
          count,
          viewportWidth,
          sideCards,
          split
        );
        const previous = painted.get(card);
        for (const key of Object.keys(frame) as (keyof typeof frame)[]) {
          if (previous?.[key] !== frame[key]) card.style[key] = frame[key];
        }
        painted.set(card, frame);
      }
    };
    const handleResize = () => {
      viewportWidth = window.innerWidth;
      paint();
    };
    paint();
    const unsubscribe = position.on("change", paint);
    window.addEventListener("resize", handleResize);
    return () => {
      unsubscribe();
      window.removeEventListener("resize", handleResize);
    };
  }, [position, count, displayIndex, sideCards, split]);

  useEffect(() => () => position.stop(), [position]);

  /* ── Empty state ───────────────────────────────────────── */

  if (count === 0) {
    return (
      <SectionShell
        sectionClassName={SECTION_SPACING}
        extraClassName={className}
        background={background}
        aside={desktopAside}
      >
        <div
          className={cn(
            "container-page flex items-center justify-center lg:h-full",
            split && "lg:ml-[42%] lg:mr-0 lg:w-[58%] lg:max-w-none"
          )}
        >
          <div className="flex w-full max-w-5xl flex-col items-center gap-6 sm:gap-8 lg:flex-row lg:justify-center lg:gap-14">
            {/* No posts yet: the card's dark tile with the shield, never stand-in artwork. */}
            <div className={cn(CARD_W, "shrink-0")}>
              <PosterCardShell
                href="/search"
                title={emptyTitle}
                description={emptyDescription}
                location="South Africa"
                cardVariant="hero"
              />
            </div>
          </div>
        </div>
      </SectionShell>
    );
  }

  /* ── Main render ───────────────────────────────────────── */

  return (
    <SectionShell
      sectionRef={containerRef}
      sectionClassName={SECTION_SPACING}
      extraClassName={className}
      background={background}
      hasListings
      aside={desktopAside}
    >
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-[12%] z-[2] hidden h-28 lg:block blur-3xl",
          background
            ? getBackgroundOverlayClasses(background.overlayPreset).topGlow
            : "bg-[radial-gradient(circle,rgba(255,255,255,0.42)_0%,rgba(255,255,255,0.08)_45%,transparent_72%)]"
        )}
        aria-hidden="true"
      />
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-[12%] z-[2] hidden h-24 lg:block blur-3xl",
          background
            ? getBackgroundOverlayClasses(background.overlayPreset).bottomGlow
            : "bg-[radial-gradient(circle,rgba(15,23,42,0.32)_0%,rgba(15,23,42,0.08)_40%,transparent_72%)]"
        )}
        aria-hidden="true"
      />
      {/* Card coverflow area */}
      <div
        ref={coverflowRef}
        className={cn(
          "relative mx-auto w-full max-w-[1680px] overflow-x-clip overflow-y-visible select-none touch-pan-y",
          split && "lg:ml-[42%] lg:mr-0 lg:w-[58%] lg:max-w-none",
          isDragging ? "cursor-grabbing" : "cursor-grab"
        )}
        onPointerDown={handlePointerDown}
        onMouseDown={handleMouseDown}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onDragStartCapture={(e) => {
          e.preventDefault();
        }}
        onClickCapture={handleClickCapture}
        onKeyDown={handleKeyDown}
        onMouseEnter={() => {
          holdRef.current = true;
        }}
        onMouseLeave={() => {
          // Keyboard focus on the slides keeps holding them after the mouse leaves.
          if (!focusHeldRef.current) holdRef.current = false;
        }}
        onFocus={holdForFocus}
        onBlur={releaseFocusHold}
        tabIndex={0}
        aria-label="Carousel slides"
        data-feed-source={feedSourceAttribute({
          kind: "rail",
          label: SHOWROOM_LABELS[surface] ?? "Showroom",
          wrap: true,
        })}
      >
        {/* Height-establishing invisible card */}
        <div className={cn("invisible mx-auto", CARD_W)} aria-hidden="true">
          <PosterCardShell
            href="#"
            title="Carousel sizing card"
            description="Hidden layout sizing element"
            location=""
            eyebrow=""
            cardVariant="hero"
          />
        </div>

        {/* Absolutely positioned coverflow cards */}
        {carouselItems.map((item, i) => {
          const offset = signedOffset(i);
          const maxVisibleDepth = sideCards ?? (isCompactViewport ? 1 : split ? 2 : 3);
          // Only mount media for visible slides at initial paint so stacked
          // offscreen cards (opacity: 0) do not download High-priority images
          // inside the hero viewport. Once the visitor interacts or the stack
          // advances, preload one full slide ahead for seamless swipes.
          const mediaWindow =
            interacted || isDragging || activeIndex !== 0 ? maxVisibleDepth + 1 : maxVisibleDepth;
          const shouldLoadMedia = Math.abs(offset) <= mediaWindow;
          const itemIsVideo = isVideoItem(item);
          // A video without a cover shows the card's logo placeholder (no media URL).
          const sideMediaFallback = item.posterUrl ?? (itemIsVideo ? undefined : item.mediaUrl);
          const activeVideoNeedsCover = offset === 0 && itemIsVideo && !item.posterUrl;
          const cardMediaUrl =
            offset === 0 && !activeVideoNeedsCover ? item.mediaUrl : sideMediaFallback;
          const renderedMediaUrl = shouldLoadMedia ? cardMediaUrl : undefined;
          const renderedPosterUrl = shouldLoadMedia ? item.posterUrl : undefined;
          const renderedLogoUrl = shouldLoadMedia ? item.logoUrl : undefined;

          return (
            <div
              key={item.id}
              className={cn(
                CARD_W,
                // will-change is applied via CSS only to the active slide and
                // its immediate neighbours (see globals.css .showroom-slide);
                // promoting all 15 slides to compositor layers exhausts mobile
                // GPU memory and causes jank.
                "showroom-slide absolute left-1/2 top-0"
              )}
              style={getInitialSlideStyle(i, count, sideCards, split)}
              data-showroom-index={i}
              data-showroom-layer={
                offset === 0 ? "active" : Math.abs(offset) <= 3 ? "stack" : "offscreen"
              }
              data-slot-offset={offset}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              {...(offset !== 0
                ? {
                    onClickCapture: (e: React.MouseEvent) => {
                      e.preventDefault();
                      e.stopPropagation();
                      pauseAutoSwipe();
                      goTo(i);
                    },
                  }
                : undefined)}
            >
              <PosterCardShell
                href={item.href}
                viewTarget={{ type: item.type, id: item.id }}
                viewSurface={surface}
                title={item.title}
                location={item.location}
                mediaUrl={renderedMediaUrl}
                isVideo={itemIsVideo && renderedMediaUrl === item.mediaUrl}
                posterUrl={renderedPosterUrl}
                logoUrl={renderedLogoUrl}
                eyebrow={item.eyebrow}
                statusLabel={item.statusLabel}
                statusClassName={item.statusClassName}
                focalX={item.focalX}
                focalY={item.focalY}
                mediaWidth={item.mediaWidth}
                mediaHeight={item.mediaHeight}
                priority={prioritizeActiveImage && offset === 0}
                mediaSizes="(max-width: 767px) and (max-height: 650px) and (orientation: portrait) 200px, (max-width: 767px) 260px, (max-width: 1023px) 300px, 440px"
                deferVideoLoadUntilPlay
                videoMode={offset === 0 ? "ambient" : undefined}
                onVideoEnded={offset === 0 ? handleVideoEnded : undefined}
                showPlaybackControl={offset === 0}
                stickyAutoplay={offset === 0}
                // Peeking side cards never autoplay; only the centered card plays.
                feedPlaybackActive={offset === 0}
                makeEntireCardClickable
                cardVariant="hero"
                fitStrategy="contain"
              />
            </div>
          );
        })}
      </div>

      {/* Screen-reader live announcer: silent while the slides change by
            themselves, polite when the visitor moves them or has paused. */}
      {count > 1 && (
        <div className="sr-only" aria-live={rotating ? "off" : "polite"} aria-atomic="true">
          {`Slide ${displayIndex + 1} of ${count}`}
        </div>
      )}

      {/* Desktop arrow controls */}
      {count > 1 && (
        <>
          <ShowroomArrowButton
            direction="prev"
            onClick={() => {
              pauseAutoSwipe();
              prev();
            }}
            onFocus={holdForArrowFocus}
            onBlur={releaseFocusHold}
            split={split}
          />
          <ShowroomArrowButton
            direction="next"
            onClick={() => {
              pauseAutoSwipe();
              next();
            }}
            onFocus={holdForArrowFocus}
            onBlur={releaseFocusHold}
            split={split}
          />
        </>
      )}
    </SectionShell>
  );
}
