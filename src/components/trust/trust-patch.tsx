"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import { cn } from "@/lib/utils";

export type { TrustPatchKind };
export type TrustPatchSize = "sm" | "md" | "lg";

const PIXELS: Record<TrustPatchSize, number> = { sm: 22, md: 32, lg: 64 };

/**
 * The patch artwork: blue shield (ID), copper hexagon (CIPC), green rosette
 * with a gold rim (Seen). Each carries its own fill so it reads on light,
 * dark and video. Decorative: the caller supplies the accessible name.
 */
export function TrustPatchArt({
  kind,
  size = "sm",
  className,
}: {
  kind: TrustPatchKind;
  size?: TrustPatchSize;
  className?: string;
}) {
  // Gradient ids must be unique per instance; useId may contain characters
  // that are awkward inside url(#…), so keep letters, digits, _ and - only.
  const gradient = `tp${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const px = PIXELS[size];
  // The stitched inner line turns to noise at 22 px.
  const stitched = size !== "sm";

  return (
    <svg
      viewBox="0 0 100 100"
      width={px}
      height={px}
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0", className)}
    >
      {kind === "id" ? (
        <>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3B6CF0" />
              <stop offset="1" stopColor="#1638A8" />
            </linearGradient>
          </defs>
          <path
            d="M50 4 L88 18 V48 C88 72 71 88 50 96 C29 88 12 72 12 48 V18 Z"
            fill={`url(#${gradient})`}
          />
          {stitched ? (
            <path
              d="M50 11 L81 23 V48 C81 68 67 81 50 88 C33 81 19 68 19 48 V23 Z"
              fill="none"
              stroke="#DCE6FF"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          ) : null}
          <rect x="30" y="36" width="40" height="28" rx="4" fill="#fff" />
          <circle cx="41" cy="48" r="5" fill="#1D4ED8" />
          <path d="M33 59c1.5-4 4.5-6 8-6s6.5 2 8 6" fill="#1D4ED8" />
          <rect x="53" y="44" width="12" height="3" rx="1.5" fill="#1D4ED8" />
          <rect x="53" y="51" width="9" height="3" rx="1.5" fill="#1D4ED8" />
        </>
      ) : kind === "cipc" ? (
        <>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#C8642A" />
              <stop offset="1" stopColor="#83300D" />
            </linearGradient>
          </defs>
          <path d="M50 4 L90 27 V73 L50 96 L10 73 V27 Z" fill={`url(#${gradient})`} />
          {stitched ? (
            <path
              d="M50 12 L83 31 V69 L50 88 L17 69 V31 Z"
              fill="none"
              stroke="#FCE3D2"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          ) : null}
          <path d="M32 66 V40 L50 31 L68 40 V66 Z" fill="#fff" />
          <rect x="38" y="44" width="6" height="6" fill="#9A3412" />
          <rect x="56" y="44" width="6" height="6" fill="#9A3412" />
          <rect x="38" y="54" width="6" height="6" fill="#9A3412" />
          <rect x="56" y="54" width="6" height="6" fill="#9A3412" />
          <rect x="47" y="56" width="6" height="10" fill="#9A3412" />
        </>
      ) : (
        <>
          <defs>
            <radialGradient id={gradient} cx=".5" cy=".4" r=".7">
              <stop offset="0" stopColor="#14664D" />
              <stop offset="1" stopColor="#062A20" />
            </radialGradient>
          </defs>
          <path
            d="M50 3l7 6 9-2 4 8 9 2 0 9 7 6-4 8 4 8-7 6 0 9-9 2-4 8-9-2-7 6-7-6-9 2-4-8-9-2 0-9-7-6 4-8-4-8 7-6 0-9 9-2 4-8 9 2z"
            fill="#D9A53A"
          />
          <circle cx="50" cy="50" r="37" fill={`url(#${gradient})`} />
          {stitched ? (
            <circle
              cx="50"
              cy="50"
              r="31"
              fill="none"
              stroke="#E3B341"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          ) : null}
          <path
            d="M24 50c7-11 16-16 26-16s19 5 26 16c-7 11-16 16-26 16s-19-5-26-16z"
            fill="#E3B341"
          />
          <circle cx="50" cy="50" r="9" fill="#0B3D2E" />
          <circle cx="53" cy="47" r="3" fill="#F3E3BF" />
        </>
      )}
    </svg>
  );
}

/**
 * One verification patch. By default it is a button that opens a small
 * explanation (name, meaning, checked date, help link) on tap, click or
 * keyboard. Pass `interactive={false}` inside a link or another control: it
 * then renders the artwork with its accessible name only.
 */
export function TrustPatch({
  kind,
  size = "sm",
  label,
  name,
  shortName,
  detail,
  showName = false,
  interactive = true,
  className,
}: {
  kind: TrustPatchKind;
  size?: TrustPatchSize;
  /** Accessible name; defaults to the patch name plus the detail. */
  label?: string;
  /** Name in the explanation; defaults to the patch name. */
  name?: string;
  /** Name beside the artwork when `showName`; defaults to `name`. */
  shortName?: string;
  /** Checked line, for example "Checked Nov 2026". */
  detail?: string;
  /** Show the name beside the artwork. */
  showName?: boolean;
  interactive?: boolean;
  className?: string;
}) {
  const shownName = name ?? TRUST_PATCH_COPY[kind].name;
  const accessibleName = label ?? (detail ? `${shownName} · ${detail}` : shownName);
  const nameText = showName ? (
    <span aria-hidden="true" className="text-xs font-semibold text-foreground">
      {shortName ?? shownName}
    </span>
  ) : null;

  if (!interactive) {
    return (
      <span
        title={accessibleName}
        className={cn("inline-flex items-center gap-1.5 align-middle", className)}
      >
        <TrustPatchArt kind={kind} size={size} />
        {nameText}
        <span className="sr-only">{accessibleName}</span>
      </span>
    );
  }

  return (
    <PatchWithPopover
      kind={kind}
      size={size}
      accessibleName={accessibleName}
      shownName={shownName}
      detail={detail}
      nameText={nameText}
      className={className}
    />
  );
}

function PatchWithPopover({
  kind,
  size,
  accessibleName,
  shownName,
  detail,
  nameText,
  className,
}: {
  kind: TrustPatchKind;
  size: TrustPatchSize;
  accessibleName: string;
  shownName: string;
  detail?: string;
  nameText: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLSpanElement>(null);
  const panelId = `${useId()}-patch`;

  // Keep the panel inside the viewport (patches near the screen edge).
  useLayoutEffect(() => {
    if (!open || !panelRef.current) {
      setShift(0);
      return;
    }
    const rect = panelRef.current.getBoundingClientRect();
    const gutter = 8;
    if (rect.right > window.innerWidth - gutter) {
      setShift(window.innerWidth - gutter - rect.right);
    } else if (rect.left < gutter) {
      setShift(gutter - rect.left);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Close only the explanation, not the viewer or dialog around it.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className={cn("relative inline-flex align-middle", className)}
      onBlur={(event) => {
        if (!wrapperRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(event) => {
          // Patches can sit inside clickable cards; the tap is for the patch.
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          // Small patches still get a comfortable tap area.
          size === "sm" && "-m-1 p-1"
        )}
      >
        <TrustPatchArt kind={kind} size={size} />
        {nameText}
        <span className="sr-only">{accessibleName}</span>
      </button>
      {open ? (
        <span
          ref={panelRef}
          id={panelId}
          role="group"
          aria-label={shownName}
          style={shift ? { transform: `translateX(${shift}px)` } : undefined}
          className="absolute left-0 top-full z-50 mt-2 block w-64 max-w-[calc(100vw-16px)] rounded-xl border border-border bg-popover p-3 text-left text-popover-foreground shadow-lg"
        >
          <span className="flex items-center gap-2">
            <TrustPatchArt kind={kind} size="md" />
            <span className="text-sm font-semibold">{shownName}</span>
          </span>
          <span className="mt-1.5 block text-[13px] leading-snug text-muted-foreground">
            {TRUST_PATCH_COPY[kind].meaning}
          </span>
          {detail ? (
            <span className="mt-1 block text-[13px] leading-snug text-muted-foreground">
              {detail}
            </span>
          ) : null}
          <Link
            href="/help/business-verification"
            prefetch={false}
            className="mt-2 inline-block text-[13px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            What the patches mean
          </Link>
        </span>
      ) : null}
    </span>
  );
}
