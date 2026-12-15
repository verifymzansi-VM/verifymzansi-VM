"use client";

import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { BRAND_SHIELD_LARGE_SRC, BrandMark } from "@/components/brand/brand-mark";
import { SaFlagStripe } from "@/components/brand/sa-flag-stripe";
import { OfficialSocialLinks } from "@/components/shared/official-social-links";
import { Button } from "@/components/ui/button";
import { getPublicRuntimeConfig } from "@/lib/public-runtime-config";

/**
 * Draws the decorative shield on a HiDPI canvas so this post-hydration pop-up
 * never registers a late <img> as the page's Largest Contentful Paint on
 * mobile. Falls back to an eager <img> when canvas 2D is unavailable.
 */
function PrelaunchShield() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(
    () => typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)
  );

  useEffect(() => {
    if (fallback) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) {
      queueMicrotask(() => {
        if (!cancelled) setFallback(true);
      });
      return () => {
        cancelled = true;
      };
    }
    const img = new window.Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.onerror = () => {
      if (!cancelled) setFallback(true);
    };
    img.src = BRAND_SHIELD_LARGE_SRC;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [fallback]);

  const className =
    "h-20 w-20 shrink-0 drop-shadow-[0_10px_30px_rgba(249,168,38,0.35)] sm:h-24 sm:w-24 [@media(max-height:760px)]:h-16 [@media(max-height:760px)]:w-16";

  if (fallback) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={BRAND_SHIELD_LARGE_SRC}
        alt=""
        aria-hidden="true"
        width={112}
        height={112}
        loading="eager"
        decoding="async"
        className={className}
      />
    );
  }

  return (
    <canvas ref={canvasRef} width={224} height={224} aria-hidden="true" className={className} />
  );
}

interface PrelaunchBannerDialogProps {
  open: boolean;
  onClose: () => void;
}

export function PrelaunchBannerDialog({ open, onClose }: PrelaunchBannerDialogProps) {
  // Browser only (loaded with ssr: false, opened after hydration), so the
  // links come from the page's runtime config without a hydration mismatch.
  const { officialSocialLinks } = getPublicRuntimeConfig();

  return (
    // Not modal: a modal marks the rest of the page aria-hidden, which breaks the
    // hydration of streamed sections that arrive while it is open. The overlay
    // below covers the page instead, and Escape or a click outside closes it.
    <DialogPrimitive.Root
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        onClose();
      }}
    >
      <DialogPrimitive.Portal>
        {open ? (
          <div
            aria-hidden="true"
            data-full-screen-popup
            className="fixed inset-0 z-[90] animate-in fade-in-0 bg-brand-green-950/85"
          />
        ) : null}
        <DialogPrimitive.Content className="brand-alive fixed left-1/2 top-1/2 z-[90] w-[calc(100%-2rem)] max-h-[calc(100dvh-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex flex-col overflow-hidden rounded-3xl border border-white/10 bg-brand-green-950 text-white shadow-2xl duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 focus:outline-none">
          <div
            aria-hidden="true"
            className="brand-aurora absolute -inset-[12%] -z-10 bg-[radial-gradient(ellipse_at_top,rgba(249,168,38,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(8,98,74,0.45),transparent_60%)]"
          />
          <div
            aria-hidden="true"
            className="mzansi-pattern pointer-events-none absolute inset-0 -z-10 opacity-[0.07] invert"
          />

          <div className="flex min-h-0 flex-col items-center overflow-y-auto overscroll-contain px-6 pb-8 pt-7 text-center [scrollbar-width:none] sm:px-8 [&::-webkit-scrollbar]:hidden [@media(max-height:760px)]:pt-5">
            <PrelaunchShield />
            <BrandMark inverse decorative size="sm" className="mt-3" />

            <DialogPrimitive.Title className="mt-4 font-display text-[2rem] font-bold leading-[1.05] tracking-[-0.03em] text-white sm:text-4xl">
              We&apos;re launching <span className="gold-shine text-brand-gold-300">soon.</span>
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-3 max-w-sm text-base leading-7 text-white/80">
              We&apos;re launching across KwaZulu-Natal first. Look around our example pages — and
              if you run a local business, you can already sign up.
            </DialogPrimitive.Description>

            <DialogPrimitive.Close asChild>
              <Button
                size="lg"
                className="mt-6 h-12 w-full bg-brand-gold-300 text-base font-semibold text-brand-gold-950 hover:bg-brand-gold-200 dark:bg-brand-gold-300 dark:text-brand-gold-950 dark:hover:bg-brand-gold-200 sm:w-auto sm:px-10"
              >
                Explore the site
              </Button>
            </DialogPrimitive.Close>
            <p className="mt-3 hidden text-xs text-white/60 sm:block">
              Or press{" "}
              <kbd className="rounded border border-white/25 px-1.5 py-0.5 font-sans">Esc</kbd>
            </p>

            <OfficialSocialLinks
              links={officialSocialLinks}
              variant="row"
              title="Follow us for launch news and updates"
              className="mt-5 w-full"
            />
          </div>

          <DialogPrimitive.Close
            aria-label="Close"
            title="Close"
            className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </DialogPrimitive.Close>
          <SaFlagStripe className="absolute inset-x-0 bottom-0" />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
