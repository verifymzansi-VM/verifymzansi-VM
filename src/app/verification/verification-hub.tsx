"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, ChevronDown, ChevronRight, Loader2 } from "lucide-react";

import { TrustPatch } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import {
  checkAction,
  checkChip,
  checkDetail,
  type BusinessCheckKind,
  type CheckStatus,
  type CheckTone,
  type VerificationSummary,
} from "@/lib/business-verification/check-status";
import { cn } from "@/lib/utils";

/** The member's own ID check, as the wizard on this page knows it. */
export type HubIdState = "done" | "in_review" | "needs_you" | "not_started";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; summary: VerificationSummary }
  | { kind: "restricted"; message: string }
  | { kind: "failed" };

const KINDS: TrustPatchKind[] = ["id", "cipc", "seen"];

const TONE: Record<CheckTone, string> = {
  ok: "bg-meaning-ok/15 text-foreground",
  warn: "bg-meaning-warn/15 text-foreground",
  bad: "bg-meaning-bad/15 text-meaning-bad",
  muted: "bg-muted text-muted-foreground",
};

const ID_CHIP: Record<HubIdState, { label: string; tone: CheckTone }> = {
  done: { label: "Done", tone: "ok" },
  in_review: { label: "In review", tone: "warn" },
  needs_you: { label: "Needs you", tone: "bad" },
  not_started: { label: "Not yet", tone: "muted" },
};

const ID_DETAIL: Record<HubIdState, string> = {
  done: "Your phone, ID and selfie were reviewed.",
  in_review: "Your details are with our review team.",
  needs_you: "One check needs another look. See below.",
  not_started: "3 checks, plus your area (needed to post). See below.",
};

function Chip({ label, tone }: { label: string; tone: CheckTone }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        TONE[tone]
      )}
    >
      {label}
    </span>
  );
}

/** Earned in colour; otherwise greyed artwork (the words stay full contrast). */
function Badge({
  kind,
  earned,
  size,
  interactive = true,
}: {
  kind: TrustPatchKind;
  earned: boolean;
  size: "sm" | "md" | "lg";
  interactive?: boolean;
}) {
  return earned ? (
    <TrustPatch kind={kind} size={size} interactive={interactive} />
  ) : (
    <span className="opacity-50 grayscale">
      <TrustPatch kind={kind} size={size} interactive={interactive} />
    </span>
  );
}

async function readSummary(signal: AbortSignal): Promise<Load> {
  try {
    const res = await fetch("/api/me/verification-summary", { cache: "no-store", signal });
    if (res.status === 401 || res.status === 403) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        kind: "restricted",
        message:
          res.status === 403
            ? (body.error ?? "Your account can't apply for badges right now.")
            : "Sign in again to see your business badges.",
      };
    }
    if (!res.ok) return { kind: "failed" };
    const summary = (await res.json()) as VerificationSummary;
    if (!Array.isArray(summary?.businesses)) return { kind: "failed" };
    return { kind: "ready", summary };
  } catch {
    return { kind: "failed" };
  }
}

/** How many businesses hold a badge kind, for the strip at the top. */
function businessEarned(summary: VerificationSummary | null, kind: BusinessCheckKind) {
  if (!summary?.businesses.length) return { earned: false, text: "Not yet" };
  const list = summary.businesses.filter((b) => kind === "seen" || !b.listing);
  const earned = list.filter((b) => b[kind].earned).length;
  if (list.length && earned === list.length) return { earned: true, text: "Earned" };
  if (earned > 0) return { earned: true, text: `Earned on ${earned} of ${list.length}` };
  if (list.some((b) => b[kind].state === "needs_you")) return { earned: false, text: "Needs you" };
  if (list.some((b) => b[kind].state === "in_review")) return { earned: false, text: "In review" };
  return { earned: false, text: "Not yet" };
}

/**
 * The verification hub: every badge and where each check stands, for the
 * member and each of their businesses. Loaded after the ID wizard, so a slow
 * or failed business read never holds the wizard up. While a wizard step is
 * open it folds to one line.
 */
export function VerificationHub({
  idState,
  collapsed,
}: {
  idState: HubIdState;
  /** A wizard step is open: show one line, expandable. */
  collapsed: boolean;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void readSummary(controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoad(result);
    });
    return () => controller.abort();
  }, []);

  const summary = load.kind === "ready" ? load.summary : null;
  // One ID truth: the business checks' view of the ID badge when there is one.
  const idReviewed = summary?.idReviewed ?? idState === "done";
  const shownIdState: HubIdState = idReviewed ? "done" : idState === "done" ? "in_review" : idState;
  const strip = {
    id: { earned: idReviewed, text: idReviewed ? "Earned" : ID_CHIP[shownIdState].label },
    cipc: businessEarned(summary, "cipc"),
    seen: businessEarned(summary, "seen"),
  };
  const earnedCount = KINDS.filter((kind) => strip[kind].earned).length;

  if (collapsed && !expanded) {
    return (
      <section aria-label="Your badges" className="surface-card flex items-center gap-3 px-4 py-3">
        <span className="flex shrink-0 items-center gap-1">
          {KINDS.map((kind) => (
            <Badge
              key={kind}
              kind={kind}
              earned={strip[kind].earned}
              size="sm"
              interactive={false}
            />
          ))}
        </span>
        <p className="min-w-0 flex-1 truncate text-sm text-foreground">
          <span className="font-semibold">Your badges:</span> {earnedCount} of 3 earned
        </p>
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-semibold text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Show all
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
        </button>
      </section>
    );
  }

  return (
    <section aria-labelledby="verification-hub-title" className="surface-card space-y-6 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="verification-hub-title" className="font-display text-lg font-semibold">
            Your badges
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Tap a badge to see what it means.</p>
        </div>
        {collapsed ? (
          <button
            type="button"
            aria-expanded
            onClick={() => setExpanded(false)}
            className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-sm font-semibold text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Show less
          </button>
        ) : null}
      </div>

      <ul className="grid gap-4 sm:grid-cols-3">
        {KINDS.map((kind) => (
          <li
            key={kind}
            className="flex items-start gap-3 sm:flex-col sm:items-center sm:text-center"
          >
            <Badge kind={kind} earned={strip[kind].earned} size="lg" />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">{TRUST_PATCH_COPY[kind].name}</p>
              <p className="text-sm font-medium text-foreground">{strip[kind].text}</p>
              <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                {TRUST_PATCH_COPY[kind].meaning}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <div>
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">You</h3>
        <div className="mt-2 flex items-center gap-3 rounded-xl border border-border p-3">
          <Badge kind="id" earned={idReviewed} size="md" interactive={false} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">ID reviewed</p>
            <p className="text-[13px] text-muted-foreground">{ID_DETAIL[shownIdState]}</p>
          </div>
          <Chip {...ID_CHIP[shownIdState]} />
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Your businesses and items
        </h3>
        <div className="mt-2">
          <BusinessSection load={load} idReviewed={idReviewed} />
        </div>
      </div>
    </section>
  );
}

function BusinessSection({ load, idReviewed }: { load: Load; idReviewed: boolean }) {
  if (load.kind === "loading")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
        Loading your business checks…
      </p>
    );
  if (load.kind === "restricted")
    return (
      <p className="rounded-xl border border-border p-3 text-sm text-foreground">
        {load.message}{" "}
        <Link href="/contact" prefetch={false} className="font-semibold text-link underline">
          Contact support
        </Link>
      </p>
    );
  if (load.kind === "failed")
    return (
      <p
        role="alert"
        className="rounded-xl border border-meaning-bad/40 bg-meaning-bad/10 p-3 text-sm"
      >
        Business checks could not be loaded. Refresh the page to try again.
      </p>
    );

  const { summary } = load;
  if (!summary.businesses.length)
    return (
      <div className="rounded-xl border-2 border-dashed border-border p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-foreground">
          <Building2 aria-hidden="true" className="h-4 w-4" />
          Verify a business or an item
        </p>
        <p className="mt-1 text-muted-foreground">
          Book a video call from a live Market post or business profile. Only the company check
          needs CIPC registration.
        </p>
        <Link
          href="/post/create-business"
          prefetch={false}
          className="mt-2 inline-flex min-h-11 items-center font-semibold text-link underline-offset-4 hover:underline"
        >
          Create a business profile
        </Link>
      </div>
    );

  return (
    <div className={cn("space-y-3", !idReviewed && "opacity-70")}>
      {!idReviewed ? (
        <p className="text-sm text-muted-foreground">Available once your ID is reviewed.</p>
      ) : null}
      <ul className="space-y-3">
        {summary.businesses.map((business) => (
          <li key={business.id} className="rounded-xl border border-border p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 font-semibold text-foreground">{business.name}</p>
              {!business.public ? <Chip label="Not public yet" tone="muted" /> : null}
            </div>
            <ul className="mt-2 divide-y divide-border/70">
              {!business.listing && (
                <CheckRow businessId={business.id} kind="cipc" status={business.cipc} />
              )}
              <CheckRow businessId={business.id} kind="seen" status={business.seen} />
            </ul>
          </li>
        ))}
      </ul>
      {summary.total > summary.businesses.length ? (
        <p className="text-sm text-muted-foreground">
          Showing {summary.businesses.length} of {summary.total}.{" "}
          <Link
            href="/dashboard/listings"
            prefetch={false}
            className="font-semibold text-link underline-offset-4 hover:underline"
          >
            See all in My posts
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function CheckRow({
  businessId,
  kind,
  status,
}: {
  businessId: string;
  kind: BusinessCheckKind;
  status: CheckStatus;
}) {
  const action = checkAction(status);
  const name = TRUST_PATCH_COPY[kind].name;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-1 last:pb-0">
      <Badge kind={kind} earned={status.earned} size="sm" interactive={false} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{name}</p>
        <p className="text-[13px] leading-snug text-muted-foreground">
          {checkDetail(kind, status)}
        </p>
      </div>
      <Chip {...checkChip(status)} />
      {action ? (
        <Link
          href={`/dashboard/businesses/${businessId}/verification?check=${kind}`}
          prefetch={false}
          aria-label={`${action}: ${name}`}
          className="inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {action}
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      ) : null}
    </li>
  );
}
