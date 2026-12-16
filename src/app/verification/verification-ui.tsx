"use client";

import Link from "next/link";
import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  EyeOff,
  Fingerprint,
  Info,
  LifeBuoy,
  Lock,
  Scale,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { BrandShield } from "@/components/shared/brand-shield";
import { TrustPatchArt } from "@/components/trust/trust-patch";
import { cn } from "@/lib/utils";

type IconType = ComponentType<SVGProps<SVGSVGElement> & { className?: string }>;

/* ── Overall status ────────────────────────────────────────────────────── */

export type OverallVerificationState =
  "not_started" | "in_progress" | "pending" | "verified" | "attention";

const OVERALL_STATE_COPY: Record<
  OverallVerificationState,
  { label: string; className: string; icon: IconType }
> = {
  not_started: {
    label: "Not started",
    className: "border-border bg-muted text-foreground",
    icon: Info,
  },
  in_progress: {
    label: "In progress",
    className:
      "border-brand-green-600/20 bg-brand-green-50 text-link dark:border-border dark:bg-muted",
    icon: Clock3,
  },
  pending: {
    label: "Submitted – pending review",
    className:
      "border-brand-gold-300/70 bg-brand-gold-50 text-meaning-star dark:border-brand-gold-400/30 dark:bg-brand-gold-400/10",
    icon: Clock3,
  },
  verified: {
    label: "Verified",
    className: "border-brand-green-600/25 bg-brand-green-600 text-white",
    icon: ShieldCheck,
  },
  attention: {
    label: "Needs attention",
    className:
      "border-brand-red-600/25 bg-brand-red-50 text-destructive dark:border-brand-red-400/30 dark:bg-brand-red-500/15",
    icon: AlertTriangle,
  },
};

export function OverallStatusPill({
  state,
  className,
}: {
  state: OverallVerificationState;
  className?: string;
}) {
  const { label, className: toneClass, icon: Icon } = OVERALL_STATE_COPY[state];
  return (
    <span
      className={cn(
        "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold sm:text-sm",
        toneClass,
        className
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">Verification status: </span>
        {label}
      </span>
    </span>
  );
}

/* ── Callouts ──────────────────────────────────────────────────────────── */

export type CalloutTone = "success" | "pending" | "attention" | "neutral";

const CALLOUT_TONES: Record<CalloutTone, { box: string; icon: string; Icon: IconType }> = {
  success: {
    box: "border-brand-green-600/20 bg-brand-green-50 text-foreground dark:border-border dark:bg-muted",
    icon: "bg-meaning-ok/10 text-meaning-ok",
    Icon: CheckCircle2,
  },
  pending: {
    box: "border-brand-gold-300/70 bg-brand-gold-50 text-meaning-star dark:border-brand-gold-400/25 dark:bg-brand-gold-400/10",
    icon: "bg-brand-gold-400/20 text-meaning-star dark:bg-brand-gold-400/15",
    Icon: Clock3,
  },
  attention: {
    box: "border-brand-red-600/20 bg-brand-red-50 text-destructive dark:border-brand-red-400/25 dark:bg-brand-red-500/10",
    icon: "bg-brand-red-600/10 text-destructive dark:bg-brand-red-400/15",
    Icon: AlertTriangle,
  },
  neutral: {
    box: "border-border bg-muted/60 text-foreground",
    icon: "bg-card text-muted-foreground",
    Icon: Info,
  },
};

export function StatusCallout({
  tone,
  title,
  children,
  icon,
  className,
  role,
}: {
  tone: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  icon?: IconType;
  className?: string;
  role?: "status" | "alert";
}) {
  const toneStyles = CALLOUT_TONES[tone];
  const Icon = icon ?? toneStyles.Icon;
  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-3.5 sm:p-4",
        toneStyles.box,
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          toneStyles.icon
        )}
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-1 pt-1 text-sm leading-6">
        {title && <p className="font-semibold leading-snug">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/* ── Full-screen flow ──────────────────────────────────────────────────── */

const FLOW_STEP_NAMES = ["Phone", "ID", "Selfie", "Area"] as const;

/**
 * Get verified, one screen at a time, in the style of the Didit check: one
 * card (the whole screen on a phone, a centred card on a computer) with a
 * slim progress line at the top, one question in the middle and the action
 * at the bottom, so nothing needs scrolling. No site header, menus or panels.
 */
export function VerificationFlowShell({
  stepNumber,
  closeHref,
  children,
}: {
  /** The step on screen (1 to 4); none while the page loads. */
  stepNumber?: number;
  closeHref: string;
  children: ReactNode;
}) {
  return (
    <div
      data-full-screen-popup
      className="flex min-h-dvh justify-center bg-background sm:items-center sm:bg-muted/60 sm:p-6"
    >
      <div className="flex min-h-dvh w-full flex-col bg-background sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:min-h-[min(720px,calc(100dvh-3rem))] sm:max-w-[440px] sm:overflow-hidden sm:rounded-[28px] sm:border sm:border-border/70 sm:shadow-xl">
        <header className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <span aria-hidden="true" className="h-11 w-11 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            {stepNumber !== undefined && (
              <div className="flex w-full max-w-44 gap-1" aria-hidden="true">
                {FLOW_STEP_NAMES.map((name, index) => (
                  <span
                    key={name}
                    className={cn(
                      "h-[3px] flex-1 rounded-full transition-colors",
                      index < stepNumber ? "bg-brand-green-600" : "bg-muted"
                    )}
                  />
                ))}
              </div>
            )}
            <p
              id="verification-title"
              className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground"
            >
              {stepNumber !== undefined
                ? `Step ${stepNumber} of ${FLOW_STEP_NAMES.length} · ${FLOW_STEP_NAMES[stepNumber - 1]}`
                : "Get verified"}
            </p>
          </div>
          <Link
            href={closeHref}
            prefetch={false}
            aria-label="Close and go back to VerifyMzansi"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Link>
        </header>
        <main
          id="main-content"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 sm:px-7"
        >
          {children}
        </main>
        <p className="flex shrink-0 items-center justify-center gap-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 text-[11px] text-muted-foreground">
          Secured by
          <BrandShield className="h-3.5 w-3.5" />
          <span className="font-semibold text-foreground">VerifyMzansi</span>
        </p>
      </div>
    </div>
  );
}

/* ── One screen of a step ──────────────────────────────────────────────── */

/**
 * One screen: an icon, a short title and one line in the middle, the fields
 * under it, and the step's actions pinned to the bottom of the card.
 */
export function StepCard({
  id,
  stepNumber,
  title,
  screenTitle,
  icon: Icon,
  art,
  why,
  children,
  className,
}: {
  id: string;
  stepNumber: number;
  /** The step's name ("ID details"): the heading's accessible name keeps it. */
  title: string;
  /** What this screen asks ("Your names"), shown instead of the step's name. */
  screenTitle?: string;
  icon: IconType;
  /** Shown instead of the icon (a partner's logo on its own screen). */
  art?: ReactNode;
  /** One short line under the title. */
  why?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const shown = screenTitle ?? title;
  return (
    <section aria-labelledby={id} className={cn("flex flex-1 flex-col pt-4", className)}>
      <div className="flex flex-col items-center text-center">
        {art ?? (
          <span
            aria-hidden="true"
            className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-green-600/10 text-link dark:bg-muted"
          >
            <Icon className="h-7 w-7" />
          </span>
        )}
        {/* The accessible name starts "Step N: Title" — e2e journeys find steps by it. */}
        <h2
          id={id}
          aria-label={`Step ${stepNumber}: ${title}${screenTitle ? `. ${screenTitle}` : ""}`}
          className="mt-3 font-display text-2xl font-bold leading-tight tracking-tight text-foreground"
        >
          {shown}
        </h2>
        {why && <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">{why}</p>}
      </div>
      <div className="mt-5 flex flex-1 flex-col gap-4">{children}</div>
    </section>
  );
}

/** Label + hint pair for a group of inputs inside a step. */
export function FieldGroupHeading({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="font-body text-sm font-semibold text-foreground">{title}</h3>
      {hint && <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * The step's actions, at the bottom of the card: the main action full width
 * on top, going back under it.
 */
export function StepActions({ children }: { children: ReactNode }) {
  return <div className="mt-auto flex flex-col-reverse gap-2 pb-1 pt-4">{children}</div>;
}

/* ── Aside panels ──────────────────────────────────────────────────────── */

const PRIVACY_POINTS: { icon: IconType; title: string }[] = [
  { icon: Lock, title: "Encrypted and access-logged" },
  { icon: EyeOff, title: "ID and selfie never shown publicly" },
  { icon: Trash2, title: "ID photo deleted after 1 month" },
  { icon: Scale, title: "Handled under POPIA" },
];

/** Shown with the independent check (automatic ID checks plan, section 3 privacy panel). */
const KEPT_ONCE_VERIFIED = {
  icon: Fingerprint,
  title:
    "Once verified: selfie and ID number kept until 90 days after you close your account; names, phone and a one-way code until 5 years after",
};

export function PrivacyPanel({ independent = false }: { independent?: boolean }) {
  const points = independent
    ? [...PRIVACY_POINTS.slice(0, 3), KEPT_ONCE_VERIFIED, ...PRIVACY_POINTS.slice(3)]
    : PRIVACY_POINTS;
  return (
    <section aria-labelledby="verification-privacy-title" className="surface-card p-4 sm:p-5">
      <h2
        id="verification-privacy-title"
        className="flex items-center gap-2 font-body text-base font-bold text-foreground"
      >
        <BrandShield className="h-5 w-5" />
        Your privacy
      </h2>
      <ul className="mt-3 space-y-2.5">
        {points.map(({ icon: Icon, title }) => (
          <li key={title} className="flex items-center gap-3 text-sm text-foreground">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
            >
              <Icon className="h-4 w-4" />
            </span>
            {title}
          </li>
        ))}
      </ul>
      <Link
        href="/privacy#retention"
        prefetch={false}
        className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
      >
        What we keep, and for how long
      </Link>
    </section>
  );
}

export function WhatHappensNextPanel({
  verified = false,
  independent = null,
}: {
  verified?: boolean;
  /** With the independent check: "unclear" (a person checks anything
   * unclear) or "declined" (the member can ask a person to look again). */
  independent?: "unclear" | "declined" | null;
}) {
  const items = verified
    ? ["Your badge shows on your profile and posts", "Update your details if they change"]
    : [
        "Finish the 3 checks and add your area",
        independent === "declined"
          ? "Didit, our independent verification partner, checks your ID. If it can’t verify you, you can ask a person to look again"
          : independent === "unclear"
            ? "Didit, our independent verification partner, checks your ID. If anything is unclear, our team checks it"
            : "Our team checks your ID, usually within 1–2 working days",
        "Your badge appears",
      ];

  return (
    <section aria-labelledby="verification-next-title" className="surface-card p-4 sm:p-5">
      <h2 id="verification-next-title" className="font-body text-base font-bold text-foreground">
        What happens next
      </h2>
      <ol className="mt-3 space-y-2.5">
        {items.map((item, index) => (
          <li key={item} className="flex items-center gap-3 text-sm text-foreground">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-green-600/10 text-xs font-bold text-link dark:bg-muted"
            >
              {index + 1}
            </span>
            {item}
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-muted/70 px-3 py-2.5">
        <TrustPatchArt kind="id" size="md" />
        <span className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">ID reviewed badge.</span> Checks done, not
          a guarantee.
        </span>
      </div>
    </section>
  );
}

export function HelpLinkCard() {
  return (
    <Link
      href="/help/verification"
      prefetch={false}
      className="surface-card flex min-h-11 items-center gap-3 p-4 transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground"
      >
        <LifeBuoy className="h-5 w-5" />
      </span>
      <span className="text-sm font-semibold text-foreground">Stuck? Get verification help</span>
    </Link>
  );
}
