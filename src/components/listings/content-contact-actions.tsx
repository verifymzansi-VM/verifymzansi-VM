"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Phone, Share2, Flag, Loader2, CheckCircle, Check, type LucideIcon } from "lucide-react";
import { WhatsAppBrandIcon } from "@/components/icons/social-brand-icons";

import { Button } from "@/components/ui/button";
import {
  contactCallPhone,
  contactPhone,
  landlineDisplay,
  whatsappLink,
} from "@/lib/utils/contact-links";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import { ContentEnquiryAction } from "./content-enquiry-action";
import { shareContent } from "@/lib/sharing/share-content";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { useDialogReturnFocus } from "@/hooks/use-dialog-return-focus";

import { CONTACT_REVEAL_ACTION } from "@/lib/contact-reveal-action";
import { useClassicSuppressed } from "@/components/immersive/classic-suppression";

import type { ContactActionConfig } from "./contact-action-types";

/** A Turnstile token lives five minutes; one older than this is not sent. */
const TOKEN_MAX_AGE_MS = 4 * 60_000;

function isFresh(token: { at: number }) {
  return Date.now() - token.at < TOKEN_MAX_AGE_MS;
}

type ContentContactActionsProps = {
  phone?: string | null;
  whatsapp?: string | null;
  showPhoneButton: boolean;
  showMessageButton: boolean;
  config: ContactActionConfig;
  messageIcon: LucideIcon;
  /** Off where the page already has its own share button (the desktop viewer's rail). */
  showShare?: boolean;
  /**
   * A private seller's number isn't in the page: when set, any visitor taps
   * "Show number" to fetch it (rate-limited, recorded). Says which methods exist.
   */
  revealable?: { phone: boolean; whatsapp: boolean } | null;
  /**
   * The page already shows another way to reach the owner (email, website or
   * social links), so this card never says there are no contact details.
   */
  hasOtherContact?: boolean;
  /** Fetch the number at once, as if "Show contact number" was tapped (video mode's sheet). */
  autoReveal?: boolean;
};

export function ContentContactActions(props: ContentContactActionsProps) {
  return (
    <ContactActionsForTarget
      key={`${props.config.reportTargetType}:${props.config.targetId}`}
      {...props}
    />
  );
}

function ContactActionsForTarget({
  phone,
  whatsapp,
  showPhoneButton,
  showMessageButton,
  config,
  messageIcon: MessageIcon,
  showShare = true,
  revealable = null,
  hasOtherContact = false,
  autoReveal = false,
}: ContentContactActionsProps) {
  const [revealed, setRevealed] = useState<{
    phone: string | null;
    whatsapp: string | null;
  } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealChallenge, setRevealChallenge] = useState(false);
  // The challenge runs quietly once the card is near the screen, so a tap only
  // sends the request. A token is used once and kept for at most four minutes.
  const [prewarm, setPrewarm] = useState(false);
  const [challengeKey, setChallengeKey] = useState(0);
  const tokenRef = useRef<{ value: string; at: number } | null>(null);
  const tappedRef = useRef(false);
  const challengeFailedRef = useRef(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const isClassicSuppressed = useClassicSuppressed();
  if (revealed) {
    phone = revealed.phone;
    whatsapp = revealed.whatsapp;
  }
  const canReveal =
    !revealed && !phone && !whatsapp && Boolean(revealable?.phone || revealable?.whatsapp);
  // The reveal answered without a number (the owner removed it meanwhile).
  const revealedNoNumber = revealed !== null && !revealed.phone && !revealed.whatsapp;

  useEffect(() => {
    if (!canReveal || prewarm || isClassicSuppressed()) return;
    const node = actionsRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setPrewarm(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canReveal, prewarm, isClassicSuppressed]);

  // Opened by a tap on WhatsApp or Call: start the reveal once, without a second tap.
  const autoRevealedRef = useRef(false);
  useEffect(() => {
    if (!autoReveal || autoRevealedRef.current || !canReveal) return;
    autoRevealedRef.current = true;
    handleRevealTap();
  });

  /** A fresh challenge for the next tap: tokens are single-use. */
  function renewChallenge() {
    tokenRef.current = null;
    challengeFailedRef.current = false;
    setChallengeKey((value) => value + 1);
  }

  function sendReveal(token: string) {
    tappedRef.current = false;
    setRevealChallenge(false);
    renewChallenge();
    void reveal(token);
  }

  function handleRevealTap() {
    setRevealError(null);
    setPrewarm(true);
    const token = tokenRef.current;
    if (token && isFresh(token)) {
      sendReveal(token.value);
      return;
    }
    tappedRef.current = true;
    setRevealChallenge(true);
    // A challenge that failed or went stale starts again.
    if (token || challengeFailedRef.current) renewChallenge();
  }

  function challengeFailed(message: string) {
    tokenRef.current = null;
    challengeFailedRef.current = true;
    // Before a tap nobody is waiting: stay quiet until the visitor asks.
    if (!tappedRef.current) return;
    tappedRef.current = false;
    setRevealChallenge(false);
    setRevealError(message);
  }

  async function reveal(turnstileToken?: string) {
    setRevealing(true);
    setRevealError(null);
    try {
      const res = await fetch("/api/contact/reveal", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          targetType: config.reportTargetType,
          targetId: config.targetId,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        phone?: string | null;
        whatsapp?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setRevealError(data.error ?? "Couldn't show the number. Try again.");
        return;
      }
      setRevealed({ phone: data.phone ?? null, whatsapp: data.whatsapp ?? null });
    } catch {
      setRevealError("Couldn't show the number. Try again.");
    } finally {
      setRevealing(false);
    }
  }

  const phoneNumber = contactCallPhone(phone);
  // A business landline is labelled as one (it takes calls only).
  const landline = landlineDisplay(phone);
  const whatsappUrl = whatsappLink(whatsapp, config.shareTitle, config.sharePath);
  // One number is shown once: on the call button when both buttons use it.
  const whatsappNumberShown = !(
    showPhoneButton &&
    phoneNumber &&
    contactPhone(whatsapp) === phoneNumber
  );
  const [reportOpen, setReportOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    []
  );

  const [reportReason, setReportReason] = useState(config.reportOptions[0]?.value ?? "other");
  const [reportDescription, setReportDescription] = useState("");
  const [reportTurnstile, setReportTurnstile] = useState("");
  const [reportCaptchaAttempt, setReportCaptchaAttempt] = useState(0);
  const [reportSending, setReportSending] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  const [reportError, setReportError] = useState("");

  const handleReportTurnstile = useCallback((token: string) => {
    setReportTurnstile(token);
  }, []);

  async function handleShare() {
    try {
      const shared = await shareContent({
        title: config.shareTitle,
        path: config.sharePath,
        targetId: config.targetId,
        targetType: config.reportTargetType,
      });
      if (shared?.method === "copy") {
        setCopied(true);
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      /* Sharing failure does not interrupt contact actions. */
    }
  }

  async function handleReport() {
    setReportError("");
    if (reportDescription.trim().length < 10) {
      setReportError("Please describe the issue in at least 10 characters.");
      return;
    }
    if (!reportTurnstile) {
      setReportError("Please complete the CAPTCHA.");
      return;
    }

    setReportSending(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          targetType: config.reportTargetType,
          targetId: config.targetId,
          reason: reportReason,
          description: reportDescription.trim(),
          turnstileToken: reportTurnstile,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || "Failed to submit report");
      }

      setReportSent(true);
      setReportDescription("");
    } catch (err: unknown) {
      setReportError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setReportSending(false);
      // Turnstile tokens are single-use: force a fresh challenge for any retry.
      setReportTurnstile("");
      setReportCaptchaAttempt((value) => value + 1);
    }
  }

  const { rememberOpener: rememberReportOpener, onCloseAutoFocus: returnFocusFromReport } =
    useDialogReturnFocus();

  return (
    <>
      <div ref={actionsRef} className="space-y-2">
        {canReveal && (
          <Button
            className="w-full gap-2"
            size="lg"
            onClick={handleRevealTap}
            disabled={revealing || revealChallenge}
          >
            {revealing || revealChallenge ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Phone aria-hidden="true" className="h-4 w-4" />
            )}
            Show contact number
          </Button>
        )}
        {canReveal && (prewarm || revealChallenge) && (
          // Out of sight unless Cloudflare asks for a click after a tap; then
          // the 150px compact box, which fits the card on a 320px phone.
          <div className={revealChallenge ? undefined : "h-0 overflow-hidden"}>
            <TurnstileWidget
              key={challengeKey}
              size="compact"
              appearance="interaction-only"
              action={CONTACT_REVEAL_ACTION}
              className="flex justify-center"
              onSuccess={(token) => {
                challengeFailedRef.current = false;
                if (tappedRef.current) sendReveal(token);
                else tokenRef.current = { value: token, at: Date.now() };
              }}
              onExpire={() => {
                // Cloudflare renews the token by itself; nothing to show.
                tokenRef.current = null;
              }}
              onError={challengeFailed}
              onUnavailable={challengeFailed}
            />
          </div>
        )}
        {revealError && (
          <p role="alert" className="text-sm text-destructive">
            {revealError}
          </p>
        )}
        {whatsappUrl && (
          <Button variant="outline" className="w-full gap-2" size="lg" asChild>
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer nofollow ugc">
              <WhatsAppBrandIcon className="h-4 w-4 shrink-0" />
              WhatsApp{whatsappNumberShown && whatsapp ? ` ${whatsapp}` : ""}
            </a>
          </Button>
        )}

        {showPhoneButton && phoneNumber && (
          <Button variant="outline" className="w-full gap-2" size="lg" asChild>
            <a href={`tel:${phoneNumber}`}>
              <Phone className="h-4 w-4" />{" "}
              {landline ? `Call (landline) ${landline}` : `Call ${phoneNumber}`}
            </a>
          </Button>
        )}

        {!canReveal &&
        !whatsappUrl &&
        !(showPhoneButton && phoneNumber) &&
        !showMessageButton &&
        !hasOtherContact ? (
          <p className="text-sm text-muted-foreground">No contact details added.</p>
        ) : revealedNoNumber ? (
          <p className="text-sm text-muted-foreground">
            {showMessageButton ? "No number shared. Send an enquiry instead." : "No number shared."}
          </p>
        ) : null}

        {showMessageButton ? (
          <ContentEnquiryAction
            config={config}
            primary={!canReveal && !whatsappUrl && !(showPhoneButton && phoneNumber)}
          >
            <MessageIcon className="h-4 w-4" />
          </ContentEnquiryAction>
        ) : null}
      </div>

      <div className={showShare ? "flex items-center justify-between" : "flex justify-end"}>
        {showShare ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-11 gap-1 px-3 text-sm sm:h-10 sm:text-xs"
            onClick={handleShare}
          >
            {copied ? <Check className="h-3 w-3" /> : <Share2 className="h-3 w-3" />}
            {copied ? "Link Copied!" : "Share"}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="h-11 gap-1 px-3 text-sm text-muted-foreground sm:h-10 sm:text-xs"
          onClick={(event) => {
            rememberReportOpener(event.currentTarget);
            setReportSent(false);
            setReportError("");
            setReportOpen(true);
          }}
        >
          <Flag className="h-3 w-3" />
          Report
        </Button>
      </div>

      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="sm:max-w-md" onCloseAutoFocus={returnFocusFromReport}>
          <DialogHeader>
            <DialogTitle>{config.reportTitle}</DialogTitle>
            <DialogDescription>
              Help keep VerifyMzansi safe. Reports are anonymous and reviewed by our moderation
              team.
            </DialogDescription>
          </DialogHeader>

          {reportSent ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <CheckCircle className="h-10 w-10 text-meaning-ok" />
              <p className="font-medium">Report submitted</p>
              <p className="text-sm text-muted-foreground">{config.reportSuccessCopy}</p>
              <DialogClose asChild>
                <Button variant="outline" size="sm" className="h-11 px-4 sm:h-10">
                  Close
                </Button>
              </DialogClose>
            </div>
          ) : (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void handleReport();
              }}
              className="space-y-4"
            >
              <div className="space-y-2">
                <Label htmlFor="report-reason">Reason</Label>
                <select
                  id="report-reason"
                  title="Report reason"
                  className="h-11 w-full rounded-md border border-input bg-muted px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-10 sm:text-sm text-foreground"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                >
                  {config.reportOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="report-description">Describe the issue</Label>
                <Textarea
                  id="report-description"
                  placeholder={config.reportPlaceholder}
                  rows={3}
                  value={reportDescription}
                  onChange={(e) => setReportDescription(e.target.value)}
                  maxLength={2000}
                />
                <p className="text-xs text-muted-foreground text-right tabular-nums">
                  {reportDescription.trim().length < 10
                    ? `${10 - reportDescription.trim().length} more characters needed`
                    : `${reportDescription.trim().length}/2000`}
                </p>
              </div>

              <TurnstileWidget
                key={reportCaptchaAttempt}
                onSuccess={handleReportTurnstile}
                onExpire={() => setReportTurnstile("")}
                onError={(error) => {
                  setReportTurnstile("");
                  setReportError(error);
                }}
                onUnavailable={() =>
                  setReportError("Security check failed to load. Refresh the page and try again.")
                }
                size="compact"
              />

              {reportError && (
                <p role="alert" className="text-sm text-destructive">
                  {reportError}
                </p>
              )}

              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="ghost" size="sm" className="h-11 px-4 sm:h-10">
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={reportSending || !reportTurnstile}
                  className="gap-2"
                >
                  {reportSending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Send report
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
