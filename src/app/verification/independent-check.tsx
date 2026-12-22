"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronRight,
  IdCard,
  Loader2,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PartnerLogo } from "@/components/shared/partner-logo";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { isIdentityCheckFrameMessage } from "@/lib/verification/identity-check-frame";
import {
  DIDIT_END_USER_TERMS_URL,
  DIDIT_PRIVACY_NOTICE_URL,
  IDENTITY_CHECK_CONSENT_VERSION,
} from "@/lib/verification/identity-check-consent";
import {
  IDENTITY_CHECK_POLL_LIMIT_MS,
  IDENTITY_CHECK_POLL_MS,
  formatAskByDate,
  identityCheckWaiting,
  parseIdentityCheckAvailability,
  type DeclineReason,
  type IdentityCheckAvailability,
  type IdentityCheckView,
} from "@/lib/verification/identity-check-view";
import { StatusCallout, StepActions } from "./verification-ui";

/**
 * The independent ID check on the ID step of Get verified (Didit plan,
 * section 3, pictures 02 to 08). Shown only when the staff setting sends
 * checks to Didit; on "manual" the step is the camera route members see
 * today.
 */

const LINK = "font-semibold text-link underline underline-offset-2";

/**
 * The member's route and latest check, read when the ID step opens (and again
 * through `refresh`, see useIdentityCheckPolling). `undefined` until the first
 * good answer; a failed later read keeps the last good answer. When the first
 * read fails, `failed` is true and the step offers Retry: the camera route
 * cannot be assumed (the photo routes ask the same question and refuse too).
 */
export function useIdentityCheck(active: boolean) {
  const [availability, setAvailability] = useState<IdentityCheckAvailability | undefined>(
    undefined
  );
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const keep = useCallback((next: IdentityCheckAvailability | null) => {
    if (next) setAvailability(next);
    setFailed(next === null);
  }, []);
  const refresh = useCallback(async () => {
    const next = await readIdentityCheck();
    keep(next);
    return next;
  }, [keep]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function load() {
      const next = await readIdentityCheck(controller.signal);
      if (!controller.signal.aborted) keep(next);
    }
    void load();
    return () => controller.abort();
  }, [active, keep, round]);
  const retry = useCallback(() => {
    setFailed(false);
    setRound((value) => value + 1);
  }, []);
  return { availability, failed: failed && availability === undefined, refresh, retry };
}

/** A read that has not answered after this long counts as failed. */
const READ_TIMEOUT_MS = 15_000;

async function readIdentityCheck(signal?: AbortSignal): Promise<IdentityCheckAvailability | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, READ_TIMEOUT_MS);
  signal?.addEventListener("abort", abort);
  try {
    const res = await fetch("/api/verification/identity-check", {
      cache: "no-store",
      signal: controller.signal,
    });
    return parseIdentityCheckAvailability(res.ok ? await res.json() : null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** When the first read of the ID step failed or did not answer. */
export function IndependentCheckReadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusCallout tone="attention" role="alert">
      <p>The ID step didn&apos;t load. Check your connection, then try again.</p>
      <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        Try again
      </Button>
    </StatusCallout>
  );
}

/** The query marker of the one reload below. */
const RELOAD_MARK = "check-reload";
/** The member's "Try the ID check again", kept across that reload (the only
 * choice the ID step can hold when it loads itself again). */
const RELOAD_CHOICE = "verification:check-reload-choice";

/** Whether the member chose "Try the ID check again" just before the page
 * loaded itself again: only with the reload's own marker in the address. */
export function readReloadChoice(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      new URL(window.location.href).searchParams.has(RELOAD_MARK) &&
      window.sessionStorage.getItem(RELOAD_CHOICE) === "try-again"
    );
  } catch {
    return false;
  }
}

/** Whether this document was loaded at /verification; null when the browser
 * cannot tell. */
function loadedAtVerification(): boolean | null {
  try {
    const entry = performance.getEntriesByType("navigation")[0];
    return entry ? new URL(entry.name).pathname === "/verification" : null;
  } catch {
    return null;
  }
}

/**
 * The check's frame and camera rules come only with a document load of
 * /verification (src/lib/middleware/security-headers.ts), and a page's rules
 * stay those of the document it was loaded as. After an in-app link to Get
 * verified the frame would be refused, so before anything starts (and before
 * an unfinished check is shown) the page loads itself once more, with a query
 * marker so it never loops. A browser that cannot tell how the page was
 * loaded also loads it once more. "blocked" (still not a document load of
 * /verification after that reload) keeps the check closed.
 *
 * The marker is taken out of the address as soon as the page has read it, so
 * it is never bookmarked, shared or carried into a return link. `tryAgain`
 * (the member's "Try the ID check again") is kept for the reloaded page.
 */
export function useCheckDocument(
  active: boolean,
  tryAgain = false
): "ready" | "reloading" | "blocked" {
  const [loaded] = useState(() => (typeof window === "undefined" ? null : loadedAtVerification()));
  const [marked] = useState(
    () =>
      typeof window !== "undefined" && new URL(window.location.href).searchParams.has(RELOAD_MARK)
  );
  useEffect(() => {
    if (!marked) return;
    try {
      window.sessionStorage.removeItem(RELOAD_CHOICE);
      const url = new URL(window.location.href);
      url.searchParams.delete(RELOAD_MARK);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch {
      // The marker stays in the address; nothing else depends on removing it.
    }
  }, [marked]);
  useEffect(() => {
    if (!active || loaded === true || marked) return;
    try {
      if (tryAgain) window.sessionStorage.setItem(RELOAD_CHOICE, "try-again");
    } catch {
      // Without storage the member chooses "Try again" once more.
    }
    const url = new URL(window.location.href);
    url.searchParams.set(RELOAD_MARK, "1");
    window.location.replace(url.toString());
  }, [active, loaded, marked, tryAgain]);
  if (!active || loaded === true) return "ready";
  if (!marked) return "reloading";
  // After the one reload: refused only when the browser says it was still not
  // a document load of /verification.
  return loaded === false ? "blocked" : "ready";
}

/** While the step's route is read, or the page loads itself again. */
export function IndependentCheckLoading({ blocked = false }: { blocked?: boolean }) {
  return blocked ? (
    <StatusCallout tone="attention" role="alert">
      <p>The ID check couldn&apos;t open on this page. Reload the page, then try again.</p>
    </StatusCallout>
  ) : (
    <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      Loading the ID step…
    </p>
  );
}

/**
 * Asks for the result every 15 seconds while a check runs (`checkId`), only
 * while visible, for at most 30 minutes per screen; then `stopped` is true
 * until the member chooses `checkAgain`.
 */
export function useIdentityCheckPolling(
  view: IdentityCheckView | null,
  checkId: string | null,
  refresh: () => Promise<unknown>
) {
  const [round, setRound] = useState(0);
  const [stoppedFor, setStoppedFor] = useState<string | null>(null);
  const current =
    identityCheckWaiting(view) && view ? `${round}:${checkId ?? ""}:${view.kind}` : null;
  useEffect(() => {
    if (!current) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt >= IDENTITY_CHECK_POLL_LIMIT_MS) {
        window.clearInterval(timer);
        setStoppedFor(current);
        return;
      }
      if (document.visibilityState === "visible") void refresh();
    }, IDENTITY_CHECK_POLL_MS);
    return () => window.clearInterval(timer);
  }, [current, refresh]);
  const checkAgain = useCallback(() => {
    setRound((value) => value + 1);
    void refresh();
  }, [refresh]);
  return { stopped: current !== null && stoppedFor === current, checkAgain };
}

/* ── 02: start ─────────────────────────────────────────────────────────── */

function InfoRow({ icon: Icon, children }: { icon: typeof IdCard; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm leading-6 text-foreground">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="pt-1">{children}</span>
    </li>
  );
}

/** The heading of the screen that hands over to the partner's check. */
export const CHECK_CONSENT_HEADING = {
  title: "Didit checks your ID",
  why: "Our independent verification partner.",
};

/** The partner's logo, shown only on that screen. */
export function CheckConsentLogo() {
  return <PartnerLogo partner="didit" />;
}

export function IndependentCheckStart({
  namesReady,
  firstName,
  lastName,
  disabled,
  onStarted,
  onBack,
}: {
  namesReady: boolean;
  firstName: string;
  lastName: string;
  disabled: boolean;
  onStarted: () => Promise<unknown>;
  onBack: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/verification/identity-check", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          consent: agreed,
          consentVersion: IDENTITY_CHECK_CONSENT_VERSION,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        setError(payload.error || "The ID check didn't start. Please try again.");
        return;
      }
      await onStarted();
    } catch {
      setError("The ID check didn't start. Check your connection and try again.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <ul className="space-y-2.5">
        <InfoRow icon={IdCard}>Photograph your SA ID with your camera</InfoRow>
        <InfoRow icon={ScanFace}>Record a short selfie video</InfoRow>
        <InfoRow icon={ShieldCheck}>
          In fully automatic mode, your ID photo stays with Didit. If approved, we keep a one-way ID
          code and an encrypted selfie for private business video checks. Your selfie stays off your
          profile.
        </InfoRow>
      </ul>
      <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/40 p-3">
        <input
          type="checkbox"
          id="identity-check-consent"
          checked={agreed}
          disabled={disabled || starting}
          onChange={(event) => setAgreed(event.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-input accent-brand-green-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:accent-brand-green-400"
        />
        <Label
          htmlFor="identity-check-consent"
          className="cursor-pointer text-xs font-normal leading-5 text-foreground"
        >
          I agree that VerifyMzansi asks Didit, our independent verification partner, to check my ID
          and my face, with my data held in Ireland (European Union) and some of Didit&apos;s
          providers in the United States, and that, where needed, VerifyMzansi staff also compare my
          selfie with my ID photo, as described in the{" "}
          <Link href="/privacy" prefetch={false} target="_blank" rel="noopener" className={LINK}>
            privacy policy
          </Link>
          , Didit&apos;s{" "}
          <a
            href={DIDIT_PRIVACY_NOTICE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            Verification Privacy Notice
          </a>{" "}
          and its{" "}
          <a
            href={DIDIT_END_USER_TERMS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            End User Terms
          </a>
          .
        </Label>
      </div>
      {error && (
        <p className="inline-form-error" role="alert">
          {error}
        </p>
      )}
      <StepActions>
        <Button variant="ghost" size="lg" onClick={onBack} className="w-full">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Button>
        <Button
          onClick={() => void start()}
          disabled={!agreed || !namesReady || disabled || starting}
          variant="trust-verified"
          size="lg"
          className="w-full"
        >
          {starting ? (
            <Loader2
              className="h-4 w-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <ScanFace className="h-4 w-4" aria-hidden="true" />
          )}
          Start ID check
        </Button>
      </StepActions>
    </>
  );
}

/* ── 02 (staff route): the consent before the ID photo is sent ────────── */

/**
 * The staff route's consent (owner decision Q22, 28 Nov 2026): before the ID
 * photo is sent, the member agrees that VerifyMzansi staff compare their selfie
 * with it. Separate and recorded, like the automatic check's consent above,
 * in the same box.
 */
export function StaffReviewConsent({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/40 p-3.5">
      <input
        type="checkbox"
        id="identity-review-consent"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 cursor-pointer rounded border-input accent-brand-green-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:accent-brand-green-400"
      />
      <Label
        htmlFor="identity-review-consent"
        className="cursor-pointer text-sm font-normal leading-6 text-foreground"
      >
        I agree that VerifyMzansi staff compare my selfie with the photo on my ID, to check
        it&apos;s really me, as described in the{" "}
        <Link href="/privacy" prefetch={false} target="_blank" rel="noopener" className={LINK}>
          privacy policy
        </Link>
        . My ID photo is deleted 30 days after the decision on my check.
      </Label>
    </div>
  );
}

/* ── 02b: the check in the page ───────────────────────────────────────── */

/** The frame's own messages are hints for the screen only: the server
 * fetches the result itself. */
function frameEvent(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data && typeof data === "object") {
    const value =
      (data as { type?: unknown; event?: unknown }).type ?? (data as { event?: unknown }).event;
    return typeof value === "string" ? value : null;
  }
  return null;
}

/** The frame's messages that mean the member left the check without
 * finishing it (Didit's own close, cancel or error). */
const FRAME_LEAVE_EVENTS = new Set(["didit:cancelled", "didit:close_request", "didit:error"]);

export function IndependentCheckFrame({
  url,
  onFinished,
  closeHref,
  fill = false,
}: {
  url: string;
  onFinished: () => void;
  /** Full screen only: where the close button, and Didit's own close,
   * cancel or error, take the member. */
  closeHref?: string;
  /** Cover the whole screen with Didit's own flow, nothing of ours around it. */
  fill?: boolean;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    function listen(event: MessageEvent) {
      if (!isIdentityCheckFrameMessage(event, frameRef.current?.contentWindow)) return;
      const name = frameEvent(event.data);
      if (name === "didit:completed") onFinished();
      else if (closeHref && name && FRAME_LEAVE_EVENTS.has(name)) {
        window.location.assign(closeHref);
      }
    }
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [onFinished, closeHref]);
  return (
    <div
      className={
        fill
          ? "fixed inset-0 z-[150] bg-white"
          : "overflow-hidden rounded-2xl border border-border bg-card"
      }
    >
      <iframe
        ref={frameRef}
        src={url}
        title="Independent ID check"
        allow="camera"
        className={
          fill
            ? "absolute inset-0 block h-full w-full border-0"
            : "block h-[640px] max-h-[80vh] w-full border-0"
        }
      />
      {fill && closeHref && (
        // The one control of ours on the check: a way out that always works,
        // whatever the check shows.
        <Link
          href={closeHref}
          prefetch={false}
          aria-label="Close the ID check and go back to VerifyMzansi"
          className="absolute right-2 top-[max(0.5rem,env(safe-area-inset-top))] z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white shadow-sm transition-colors hover:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

/* ── 03: checking ─────────────────────────────────────────────────────── */

export function IndependentCheckChecking({
  stopped = false,
  onCheckAgain,
}: {
  /** The page stopped asking by itself (after 30 minutes). */
  stopped?: boolean;
  onCheckAgain?: () => void;
}) {
  return (
    <div role="status" className="space-y-3 px-2 py-6 text-center">
      <span
        aria-hidden="true"
        className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-green-600/10 text-link dark:bg-muted"
      >
        <Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" />
      </span>
      <h3 className="font-display text-2xl font-bold text-foreground">Checking your ID</h3>
      {stopped ? (
        <>
          <p className="text-sm leading-6 text-muted-foreground">
            This is taking longer than usual.
          </p>
          <Button variant="outline" onClick={onCheckAgain}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Check again
          </Button>
        </>
      ) : (
        <p className="text-sm leading-6 text-muted-foreground">
          Didit is checking your photos. This usually takes less than a minute, and this page
          updates by itself.
        </p>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        You can close this page. We&apos;ll show the result here.
      </p>
    </div>
  );
}

/* ── 04 and 05: results that move on to the location step ─────────────── */

function ContinueButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <StepActions>
      <Button variant="trust-verified" size="lg" className="w-full" onClick={onClick}>
        {label}
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </StepActions>
  );
}

export function IndependentCheckApproved({
  fullName,
  publicName,
  onContinue,
}: {
  fullName: string | null;
  publicName: string | null;
  onContinue: () => void;
}) {
  return (
    <>
      <StatusCallout tone="success" title="Your ID is verified." role="status">
        {fullName ? (
          <p>
            Your name on VerifyMzansi is now <strong>{fullName}</strong>, exactly as on your ID. It
            can&apos;t be changed later.{publicName ? ` Buyers see “${publicName}”.` : ""}
          </p>
        ) : (
          <p>
            Your name on VerifyMzansi is now exactly as on your ID. It can&apos;t be changed later.
          </p>
        )}
      </StatusCallout>
      <ContinueButton label="Continue to location" onClick={onContinue} />
    </>
  );
}

export function IndependentCheckWithStaff({ onContinue }: { onContinue: () => void }) {
  return (
    <>
      <StatusCallout
        tone="pending"
        icon={UserCheck}
        title="A person will check your ID."
        role="status"
      >
        <p>
          The automatic check couldn&apos;t confirm everything, so one of our team will look at your
          photos. This usually takes 1–2 working days. We&apos;ll notify you; you don&apos;t need to
          do anything.
        </p>
      </StatusCallout>
      <ContinueButton label="Meanwhile, add your location" onClick={onContinue} />
    </>
  );
}

/* ── 06 and 07: a fully automatic decline ─────────────────────────────── */

const DECLINE_TEXT: Record<DeclineReason, { text: string; tip: string }> = {
  names_differ: {
    text: "The names you typed don't match the names on your ID.",
    tip: "Tip: type every first name and your surname exactly as on your ID.",
  },
  id_unreadable: {
    text: "Your ID or its ID number couldn't be read.",
    tip: "Tip: photograph the ID in good light, with all four corners in view and no glare.",
  },
  under_18: {
    text: "You need to be 18 or older to be verified.",
    tip: "If your ID shows you are 18 or older, ask a person to look again.",
  },
  photo_not_matched: {
    text: "The automatic check couldn't confirm that the ID, your selfie and the names you typed belong together.",
    tip: "Tip: type every first name exactly as on your ID, and photograph the ID in good light with no glare.",
  },
  not_confirmed: {
    text: "The automatic check couldn't confirm your ID.",
    tip: "If you think this is wrong, ask a person to look again.",
  },
  // A banned ID number or one verified on another account; never says which.
  identity_blocked: {
    text: "These identity details can't be used on VerifyMzansi.",
    tip: `If you think this is a mistake, contact support at ${SUPPORT_CONTACT_EMAIL}.`,
  },
};

/** The tip when a person can no longer be asked (the 5 days passed, or the
 * decline cannot go to a person): never point to a button that isn't there. */
const NO_ASK_TIP = `If you think this is wrong, contact support at ${SUPPORT_CONTACT_EMAIL}.`;
const tipFor = (reason: DeclineReason, canAsk: boolean) =>
  !canAsk && (reason === "not_confirmed" || reason === "under_18")
    ? NO_ASK_TIP
    : DECLINE_TEXT[reason].tip;

const ASK_NOTE = { min: 20, max: 2000 } as const;

function AskPersonForm({
  checkId,
  askBy,
  onSent,
  onCancel,
}: {
  checkId: string;
  askBy: string;
  onSent: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = note.trim().length;

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/verification/identity-check/ask", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ checkId, reason: note.trim() }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        setError(payload.error || "Your request wasn't sent. Please try again.");
        return;
      }
      await onSent();
    } catch {
      setError("Your request wasn't sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-labelledby="ask-person-title"
      className="space-y-3 rounded-2xl border border-border p-4"
    >
      <h3 id="ask-person-title" className="font-display text-xl font-bold text-foreground">
        Ask our team to review
      </h3>
      <p className="text-sm leading-6 text-muted-foreground">
        This check was completed automatically, so you can ask our team to review it by hand. A
        reviewer will look at your ID photo, your selfie, and the names you typed, and let you know
        the outcome. You can ask once for each check{askBy ? `, by ${askBy}` : ""}.
      </p>
      <div className="space-y-2">
        <Label htmlFor="ask-person-note">Anything we should know?</Label>
        <Textarea
          id="ask-person-note"
          value={note}
          maxLength={ASK_NOTE.max}
          rows={4}
          aria-describedby="ask-person-count"
          onChange={(event) => setNote(event.target.value)}
        />
        <p id="ask-person-count" className="text-xs text-muted-foreground">
          At least {ASK_NOTE.min} characters · {length}/{ASK_NOTE.max}
        </p>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        We keep your photos only while your review is open. If our team can&apos;t accept your check
        either, we delete your photos, ID number, and names, and keep only a non-reversible security
        token that stops the same ID being used twice.
      </p>
      {error && (
        <p className="inline-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel} disabled={sending}>
          Cancel
        </Button>
        <Button
          variant="trust-verified"
          onClick={() => void send()}
          disabled={sending || length < ASK_NOTE.min}
        >
          {sending && (
            <Loader2
              className="h-4 w-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          )}
          Ask our team to review
        </Button>
      </div>
    </section>
  );
}

export function IndependentCheckDeclined({
  view,
  onTryAgain,
  onAsked,
}: {
  view: Extract<IdentityCheckView, { kind: "declined" }>;
  onTryAgain: () => void;
  onAsked: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const words = DECLINE_TEXT[view.reason];
  const askBy = formatAskByDate(view.askBy);
  return (
    <>
      <StatusCallout tone="attention" title="We couldn’t verify your ID." role="alert">
        <p>{words.text}</p>
        <p className="text-xs leading-5">{tipFor(view.reason, view.canAsk)}</p>
      </StatusCallout>
      {asking ? (
        <AskPersonForm
          checkId={view.checkId}
          askBy={askBy}
          onSent={onAsked}
          onCancel={() => setAsking(false)}
        />
      ) : (
        <>
          {view.canRetry && (
            <section className="space-y-3 rounded-2xl border border-border p-4">
              <h3 className="flex items-center gap-2 font-body text-base font-semibold text-foreground">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Try again
              </h3>
              <p className="text-sm text-muted-foreground">
                You can try the ID check up to 3 times in 7 days.
              </p>
              <Button variant="trust-verified" size="lg" className="w-full" onClick={onTryAgain}>
                Try the ID check again
              </Button>
            </section>
          )}
          {!view.canAsk && (
            <p className="text-sm">
              For help with this decision, contact{" "}
              <a className="underline" href={`mailto:${SUPPORT_CONTACT_EMAIL}`}>
                support
              </a>
              . Please don&apos;t send photos or your ID number.
            </p>
          )}
          {view.canAsk && (
            <section className="space-y-3 rounded-2xl border border-border p-4">
              <h3 className="flex items-center gap-2 font-body text-base font-semibold text-foreground">
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                Think we got it wrong?
              </h3>
              <p className="text-sm text-muted-foreground">
                A person from our team looks at your photos and decides.
                {askBy ? ` Ask by ${askBy}.` : ""}
              </p>
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={() => setAsking(true)}
              >
                Ask a person to look again
              </Button>
            </section>
          )}
        </>
      )}
    </>
  );
}

/* ── 08: paused or over the limit ─────────────────────────────────────── */

export function AutomaticCheckFallbackNote() {
  return (
    <StatusCallout tone="neutral">
      <p>
        The automatic check isn&apos;t available right now. Take your photos here and one of our
        team will check them.
      </p>
    </StatusCallout>
  );
}
