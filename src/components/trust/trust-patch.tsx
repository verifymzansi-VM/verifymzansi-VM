"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import { cn } from "@/lib/utils";

export type { TrustPatchKind };
export type TrustPatchSize = "sm" | "md" | "lg";

const PIXELS: Record<TrustPatchSize, number> = { sm: 22, md: 32, lg: 64 };

/**
 * The patch artwork (owner's Option A, 4 Dec 2026): navy and gold shield
 * (ID), bronze seal (CIPC), green and gold seal (Seen). Transparent images
 * that read on light, dark and video. Decorative: the caller supplies the
 * accessible name.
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
  const px = PIXELS[size];
  return (
    // A fixed 192 px file shown at 22, 32 or 64 px; next/image adds nothing here.
    // Lazy loading avoids fetching desktop-only patches on phones (and vice versa).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/images/patches/${kind}.webp`}
      width={px}
      height={px}
      alt=""
      aria-hidden="true"
      draggable={false}
      loading="lazy"
      decoding="async"
      className={cn("shrink-0 select-none object-contain", className)}
    />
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
