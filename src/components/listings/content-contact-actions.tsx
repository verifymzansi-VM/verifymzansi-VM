"use client";

import { Fragment, type ReactNode, useState, useCallback, useEffect, useRef } from "react";
import type { MainAction } from "@/lib/business/main-action";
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

import { useClassicSuppressed } from "@/components/immersive/classic-suppression";

import type { ContactActionConfig } from "./contact-action-types";
import { reachTarget, useReachOwner } from "@/components/contact/reach-owner";

type ContentContactActionsProps = {
  phone?: string | null;
  whatsapp?: string | null;
  showPhoneButton: boolean;
  showMessageButton: boolean;
  config: ContactActionConfig;
  messageIcon: LucideIcon;
  /** Off where the page already has its own share button (the desktop viewer's rail). */
  showShare?: boolean;
  /** Off where the page already has its own report button (the desktop viewer's rail). */
  showReport?: boolean;
  /**
   * A private seller's number isn't in the page: when set, WhatsApp and Call
   * fetch it on the tap (rate-limited) and open the chat or the dialer. Says
   * which methods exist.
   */
  revealable?: { phone: boolean; whatsapp: boolean } | null;
  /**
   * The page already shows another way to reach the owner (email, website or
   * social links), so this card never says there are no contact details.
   */
  hasOtherContact?: boolean;
  ranked?: MainAction[];
  links?: Partial<Record<MainAction, ReactNode>>;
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
  showReport = true,
  revealable = null,
  hasOtherContact = false,
  ranked,
  links,
}: ContentContactActionsProps) {
  // The quiet anti-spam check runs once the card is near the screen, so a tap
  // on WhatsApp or Call opens the chat or the dialer straight away.
  const [nearScreen, setNearScreen] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const isClassicSuppressed = useClassicSuppressed();
  const hasRevealable = Boolean(revealable?.phone || revealable?.whatsapp) && !phone && !whatsapp;
  const reach = useReachOwner(hasRevealable ? reachTarget(config) : null, {
    armed: nearScreen,
    shareTitle: config.shareTitle,
    sharePath: config.sharePath,
  });
  const revealed = reach.numbers;
  if (revealed) {
    phone = revealed.phone;
    whatsapp = revealed.whatsapp;
  }
  const canReveal = hasRevealable && !revealed;
  // The reveal answered without a number (the owner removed it meanwhile).
  const revealedNoNumber = revealed !== null && !revealed.phone && !revealed.whatsapp;

  useEffect(() => {
    if (!canReveal || nearScreen || isClassicSuppressed()) return;
    const node = actionsRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearScreen(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canReveal, nearScreen, isClassicSuppressed]);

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

  const first = ranked?.[0];
  const buttons: Partial<Record<MainAction, ReactNode>> = {
    ...links,
    whatsapp: (
      <>
        {" "}
        {canReveal && revealable?.whatsapp ? (
          <Button
            variant={first ? (first === "whatsapp" ? "default" : "outline") : "default"}
            className="w-full gap-2"
            size="lg"
            onClick={() => reach.reach("whatsapp")}
            disabled={reach.busy !== null}
            aria-busy={reach.busy === "whatsapp"}
            data-contact-action="whatsapp_click"
          >
            {reach.busy === "whatsapp" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <WhatsAppBrandIcon className="h-4 w-4 shrink-0" />
            )}
            WhatsApp
          </Button>
        ) : null}
        {whatsappUrl && (
          <Button
            variant={first === "whatsapp" ? "default" : "outline"}
            className="w-full gap-2"
            size="lg"
            asChild
          >
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer nofollow ugc">
              <WhatsAppBrandIcon className="h-4 w-4 shrink-0" />
              WhatsApp{whatsappNumberShown && whatsapp ? ` ${whatsapp}` : ""}
            </a>
          </Button>
        )}
      </>
    ),
    call: (
      <>
        {canReveal && revealable?.phone ? (
          <Button
            variant={
              first
                ? first === "call"
                  ? "default"
                  : "outline"
                : revealable.whatsapp
                  ? "outline"
                  : "default"
            }
            className="w-full gap-2"
            size="lg"
            onClick={() => reach.reach("call")}
            disabled={reach.busy !== null}
            aria-busy={reach.busy === "call"}
            data-contact-action="phone_click"
          >
            {reach.busy === "call" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Phone aria-hidden="true" className="h-4 w-4" />
            )}
            Call
          </Button>
        ) : null}
        {showPhoneButton && phoneNumber && (
          <Button
            variant={first === "call" ? "default" : "outline"}
            className="w-full gap-2"
            size="lg"
            asChild
          >
            <a href={`tel:${phoneNumber}`}>
              <Phone className="h-4 w-4" />{" "}
              {landline ? `Call (landline) ${landline}` : `Call ${phoneNumber}`}
            </a>
          </Button>
        )}
      </>
    ),
    enquiry: showMessageButton ? (
      <ContentEnquiryAction
        config={config}
        primary={
          first
            ? first === "enquiry"
            : !canReveal && !whatsappUrl && !(showPhoneButton && phoneNumber)
        }
      >
        <MessageIcon className="h-4 w-4" />
      </ContentEnquiryAction>
    ) : null,
  };
  const order = [...new Set([...(ranked ?? []), ...(Object.keys(buttons) as MainAction[])])];
  return (
    <>
      <div ref={actionsRef} className="space-y-2">
        {order.map((key) => (
          <Fragment key={key}>{buttons[key]}</Fragment>
        ))}
        {reach.error && (
          <p role="alert" className="text-sm text-destructive">
            {reach.error}
          </p>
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
      </div>

      {showShare || showReport ? (
        <div className={showShare ? "flex items-center justify-between" : "flex justify-end"}>
          {showShare ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-11 gap-1 px-3 text-sm sm:h-10 sm:text-xs"
              onClick={handleShare}
            >
              {copied ? <Check className="h-3 w-3" /> : <Share2 className="h-3 w-3" />}
              {copied ? "Link copied!" : "Share"}
            </Button>
          ) : null}
          {showReport ? (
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
          ) : null}
        </div>
      ) : null}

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
