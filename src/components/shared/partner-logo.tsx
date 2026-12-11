import { cn } from "@/lib/utils";

/**
 * A partner's logo on a small white tile, in the partner's own colours and
 * unchanged, so it reads the same on light, dark and dark-green surfaces.
 * Plain facts, not an endorsement: never wrapped in a link to the partner.
 *
 * - Ozow: the logo from Ozow's own website header (150 x 49 px), until Ozow
 *   supplies merchant logo files; Ozow publishes none.
 * - Didit: the official colour lockup from didit.me/brand. The file carries
 *   Didit's clear space inside its own box, so it is drawn 56 px tall and
 *   overlaps the tile's edges (clipped, only clear space is cut); the visible
 *   lockup is about 62 px wide (Didit's minimum is 50 px).
 */
export type Partner = "ozow" | "didit";

const LOGOS = {
  ozow: {
    src: "/images/partners/ozow-logo.png",
    alt: "Ozow",
    width: 150,
    height: 49,
    className: "h-8 w-auto",
  },
  didit: {
    src: "/images/partners/didit-logo-colour.svg",
    alt: "Didit",
    width: 96,
    height: 56,
    className: "-my-2 h-14 w-auto",
  },
} as const;

export function PartnerLogo({ partner, className }: { partner: Partner; className?: string }) {
  const logo = LOGOS[partner];
  return (
    <span
      className={cn(
        "flex h-10 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white px-2 shadow-[0_6px_20px_rgba(0,0,0,0.18)] ring-1 ring-black/5",
        className
      )}
    >
      {/* A plain img: small fixed files with nothing to optimise, and it works
          where next/image cannot read the page address (client tests). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={logo.src}
        alt={logo.alt}
        width={logo.width}
        height={logo.height}
        loading="lazy"
        decoding="async"
        className={logo.className}
      />
    </span>
  );
}
