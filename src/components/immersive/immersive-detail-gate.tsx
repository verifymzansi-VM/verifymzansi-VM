"use client";

import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ClassicSuppressionProvider } from "@/components/immersive/classic-suppression";
import dynamic from "next/dynamic";
import { PostDetailLoading } from "@/components/immersive/post-detail-loading";
import { IMMERSIVE_MIN_WIDTH_QUERY } from "@/lib/feed/session";
import type { FeedSlide } from "@/lib/feed/types";
import { trackContentViewAfterDwell } from "@/lib/views/content-views";

// Loaded only on desktop; a failed download falls back to the classic page.
const ImmersiveViewer = dynamic(
  () => import("@/components/immersive/immersive-viewer").then((module) => module.ImmersiveViewer),
  {
    ssr: false,
    loading: () => <PostDetailLoading desktopOnly />,
  }
);

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

class ViewerBoundary extends Component<
  { children: ReactNode; onFail: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("[ImmersiveViewer]", error);
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Mode = "pending" | "immersive" | "classic";

function pageShell(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-desktop-scale]");
}

/**
 * Desktop (1024px and wider) post pages open in the full-screen viewer; phones
 * and tablets keep the classic page, which the server always renders (search
 * engines, no-JavaScript visitors and the fallback all get it).
 *
 * Before the browser runs any script the classic page is covered by the brand
 * surface for up to three seconds (CSS only, see globals.css), so the switch
 * never flashes. If the viewer fails, the classic page comes back and counts
 * the visit itself.
 */
/** The viewer is never the suppressed classic page. */
const notSuppressed = () => false;

export function ImmersiveDetailGate({
  initialSlide,
  children,
}: {
  initialSlide: FeedSlide;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const classicRef = useRef<HTMLDivElement>(null);
  // Decided in the first browser render, before any child effect reads it.
  // Never rendered, so it cannot cause a hydration mismatch.
  const [desktopAtStart] = useState(
    () => typeof window !== "undefined" && window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY).matches
  );
  const fellBack = useRef(false);
  // Cancels the classic page's pending view when the page is left first.
  const cancelView = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelView.current?.(), []);
  const isSuppressed = useCallback(() => desktopAtStart && !fellBack.current, [desktopAtStart]);
  const [mode, setMode] = useState<Mode>("pending");
  const activeHref = useRef(initialSlide.href);

  useIsomorphicLayoutEffect(() => {
    const query = window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY);
    if (query.matches) {
      // Reserve viewport height BEFORE hiding classic content so sibling footers
      // never shift into the desktop viewport (even under .desktop-page-scale).
      wrapperRef.current?.classList.add("min-h-[200vh]");
      // Hide synchronously so the classic player never starts behind the viewer.
      classicRef.current?.setAttribute("hidden", "");
      setMode("immersive");
    } else {
      setMode("classic");
    }
  }, []);

  useEffect(() => {
    const query = window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY);
    function onChange() {
      if (query.matches) return;
      // Narrowing the window: show the classic page of the post on screen,
      // never the stale page of the post that was opened first.
      const current = `${window.location.pathname}`;
      if (activeHref.current !== initialSlide.href || current !== initialSlide.href) {
        window.location.assign(activeHref.current);
        return;
      }
      setMode("classic");
    }
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [initialSlide.href]);

  useEffect(() => {
    if (mode !== "immersive") return;
    const shell = pageShell();
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    // The page underneath is out of reach while the viewer is open.
    shell?.setAttribute("inert", "");
    root.style.overflow = "hidden";
    return () => {
      shell?.removeAttribute("inert");
      root.style.overflow = previousOverflow;
    };
  }, [mode]);

  const fallBack = useCallback(() => {
    fellBack.current = true;
    wrapperRef.current?.classList.remove("min-h-[200vh]");
    classicRef.current?.removeAttribute("hidden");
    setMode("classic");
    // The classic page counts once it has been visible for two seconds.
    cancelView.current?.();
    cancelView.current = trackContentViewAfterDwell({
      type: initialSlide.targetType,
      id: initialSlide.id,
      source: "page",
      surface: "detail",
    });
  }, [initialSlide]);

  return (
    <ClassicSuppressionProvider value={isSuppressed}>
      <div ref={wrapperRef} className={mode === "immersive" ? "min-h-[200vh]" : undefined}>
        <div
          ref={classicRef}
          data-immersive-pending={mode === "pending" ? "" : undefined}
          hidden={mode === "immersive"}
        >
          {children}
        </div>
        {/* Keep main-column height while the portaled viewer covers the screen so
            the sibling footer never jumps upward into the viewport (CLS). */}
        {mode === "immersive" ? (
          <div aria-hidden="true" data-immersive-spacer className="min-h-[200vh]" />
        ) : null}
      </div>
      {mode === "immersive"
        ? createPortal(
            // Context passes through portals: without this reset the viewer's own
            // videos read the classic page's suppression and never get a source.
            <ClassicSuppressionProvider value={notSuppressed}>
              <ViewerBoundary onFail={fallBack}>
                <ImmersiveViewer
                  initialSlide={initialSlide}
                  onActiveHrefChange={(href) => {
                    activeHref.current = href;
                  }}
                />
              </ViewerBoundary>
            </ClassicSuppressionProvider>,
            document.body
          )
        : null}
    </ClassicSuppressionProvider>
  );
}
