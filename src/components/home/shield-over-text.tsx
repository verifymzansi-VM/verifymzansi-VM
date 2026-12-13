"use client";

import Image from "next/image";
import { useLayoutEffect, useRef } from "react";
import { BRAND_SHIELD_LARGE_SRC } from "@/components/brand";

/**
 * The shield logo, centred over the text below it. The text's right edge is
 * ragged and moves with the screen width, so the shield measures the lines
 * that follow it and shifts to their true centre (a transform, so nothing
 * else moves).
 */
export function ShieldOverText() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const shield = ref.current;
    const column = shield?.parentElement;
    // Without line measuring (older browsers) the shield stays centred on the column.
    if (!shield || !column || typeof Range.prototype.getClientRects !== "function") return;

    const desktopQuery =
      typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1024px)") : null;
    const isVisibleDesktop = () => (desktopQuery ? desktopQuery.matches : true);

    const place = () => {
      // HomeWelcome is hidden below lg (1024px): skip DOM range measurement on phones/tablets.
      if (!isVisibleDesktop()) return;
      let left = Infinity;
      let right = -Infinity;
      for (let el = shield.nextElementSibling; el; el = el.nextElementSibling) {
        // The patch line under the divider is not part of the welcome text.
        if (el.matches("[data-shield-ignore]")) continue;
        const range = document.createRange();
        range.selectNodeContents(el);
        for (const rect of range.getClientRects()) {
          if (rect.width < 1) continue;
          left = Math.min(left, rect.left);
          right = Math.max(right, rect.right);
        }
      }
      if (!Number.isFinite(left)) return;
      shield.style.transform = "";
      const box = shield.getBoundingClientRect();
      const shift = (left + right) / 2 - (box.left + box.width / 2);
      shield.style.transform = `translateX(${Math.round(shift)}px)`;
    };

    place();
    void document.fonts?.ready.then(place);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (observer && isVisibleDesktop()) observer.observe(column);
    const onBreakpointChange = () => {
      if (isVisibleDesktop()) {
        place();
        observer?.observe(column);
      } else {
        observer?.disconnect();
      }
    };
    desktopQuery?.addEventListener?.("change", onBreakpointChange);
    return () => {
      observer?.disconnect();
      desktopQuery?.removeEventListener?.("change", onBreakpointChange);
    };
  }, []);

  return (
    <div
      ref={ref}
      className="relative mx-auto h-32 w-32 xl:h-36 xl:w-36 2xl:h-40 2xl:w-40 [@media(max-height:820px)]:h-28 [@media(max-height:820px)]:w-28 [@media(max-height:640px)]:h-24 [@media(max-height:640px)]:w-24"
    >
      {/* A soft gold halo sets the shield apart from the green. */}
      <div
        aria-hidden="true"
        className="absolute -inset-7 rounded-full bg-[radial-gradient(circle,rgba(255,194,77,0.30),transparent_68%)]"
      />
      <Image
        src={BRAND_SHIELD_LARGE_SRC}
        alt="VerifyMzansi"
        width={352}
        height={352}
        unoptimized
        loading="eager"
        className="relative h-full w-full object-contain drop-shadow-[0_16px_28px_rgba(0,0,0,0.42)]"
      />
    </div>
  );
}
