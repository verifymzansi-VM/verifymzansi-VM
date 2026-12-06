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

    const place = () => {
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
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="relative mx-auto h-24 w-24 xl:h-28 xl:w-28 [@media(max-height:820px)]:h-16 [@media(max-height:820px)]:w-16"
    >
      {/* A soft gold halo sets the shield apart from the green. */}
      <div
        aria-hidden="true"
        className="absolute -inset-6 rounded-full bg-[radial-gradient(circle,rgba(255,194,77,0.28),transparent_68%)]"
      />
      <Image
        src={BRAND_SHIELD_LARGE_SRC}
        alt="VerifyMzansi"
        width={352}
        height={352}
        unoptimized
        className="relative h-full w-full object-contain drop-shadow-[0_14px_24px_rgba(0,0,0,0.4)]"
      />
    </div>
  );
}
