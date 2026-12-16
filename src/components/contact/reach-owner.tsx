"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Loader2, Phone } from "lucide-react";
import { WhatsAppBrandIcon } from "@/components/icons/social-brand-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CheckCancelled,
  arm,
  getRevealed,
  revealKey,
  revealNumbers,
  subscribe,
  type RevealTarget,
  type RevealedNumbers,
} from "@/lib/contact/reveal-store";
import { contactCallPhone, landlineDisplay, whatsappLink } from "@/lib/utils/contact-links";
import { cn } from "@/lib/utils";

export type ReachChannel = "whatsapp" | "call";

/** A phone (touch screen): Call opens the dialer. On a computer it shows the number. */
function onPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

/** The tap that started this still counts as the visitor's (so the browser lets us open the app). */
function tapStillActive(): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } })
    .userActivation;
  return activation ? activation.isActive : true;
}

export type ReachOwner = {
  numbers: RevealedNumbers | null;
  /** The chat link (with the post's name typed) or tel: link, once the number is known. */
  href: (channel: ReachChannel) => string | null;
  busy: ReachChannel | null;
  error: string | null;
  /** Call from the button's click: opens WhatsApp or the dialer as soon as the number is in. */
  reach: (channel: ReachChannel) => void;
  sheetOpen: boolean;
  setSheetOpen: (open: boolean) => void;
};

/**
 * WhatsApp and Call for a private seller, whose number is never in the page.
 * A tap fetches the number (behind the page's quiet anti-spam check, kept
 * ready while `armed`) and opens WhatsApp, with the post's name typed, or the
 * phone's dialer, straight away. If the browser no longer lets the page open
 * an app (the check took too long), or on a computer for Call, a sheet shows
 * the number to tap instead. Every button for the same post shares the
 * number once it is in.
 */
export function useReachOwner(
  target: RevealTarget | null,
  {
    armed,
    shareTitle,
    sharePath,
  }: {
    armed: boolean;
    shareTitle: string;
    sharePath: string;
  }
): ReachOwner {
  const key = target ? revealKey(target) : null;
  const numbers = useSyncExternalStore(
    subscribe,
    () => (key ? getRevealed(key) : null),
    () => null
  );
  const [busy, setBusy] = useState<ReachChannel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const needsCheck = Boolean(key) && !numbers && armed;
  useEffect(() => (needsCheck ? arm() : undefined), [needsCheck]);

  const href = useCallback(
    (channel: ReachChannel) => {
      if (!numbers) return null;
      if (channel === "whatsapp") return whatsappLink(numbers.whatsapp, shareTitle, sharePath);
      const phone = contactCallPhone(numbers.phone);
      return phone ? `tel:${phone}` : null;
    },
    [numbers, shareTitle, sharePath]
  );

  const reach = useCallback(
    (channel: ReachChannel) => {
      if (!target) return;
      setError(null);
      setBusy(channel);
      revealNumbers(target)
        .then((found) => {
          const link =
            channel === "whatsapp"
              ? whatsappLink(found.whatsapp, shareTitle, sharePath)
              : contactCallPhone(found.phone)
                ? `tel:${contactCallPhone(found.phone)}`
                : null;
          if (!link) {
            setError(
              channel === "whatsapp"
                ? "This number isn't on WhatsApp any more."
                : "This number can't take calls any more."
            );
            setSheetOpen(true);
            return;
          }
          // A computer has no dialer: show the number. A late answer: one more tap.
          if ((channel === "call" && !onPhone()) || !tapStillActive()) {
            setSheetOpen(true);
            return;
          }
          if (channel === "call") {
            window.location.href = link;
            return;
          }
          const chat = window.open(link, "_blank");
          if (chat) chat.opener = null;
          else setSheetOpen(true);
        })
        .catch((cause: unknown) => {
          // The visitor closed the check card: they changed their mind.
          if (cause instanceof CheckCancelled) return;
          setError(cause instanceof Error ? cause.message : "Couldn't get the number. Try again.");
          setSheetOpen(true);
        })
        .finally(() => setBusy(null));
    },
    [target, shareTitle, sharePath]
  );

  return { numbers, href, busy, error, reach, sheetOpen, setSheetOpen };
}

/**
 * The number to tap, when the app could not be opened by itself: on a
 * computer for Call, after a slow check, or after an error (with Try again).
 */
export function ReachSheet({
  owner,
  name,
  revealable,
  contentClassName,
}: {
  owner: ReachOwner;
  name: string;
  revealable: { phone: boolean; whatsapp: boolean } | null;
  contentClassName?: string;
}) {
  const whatsapp = owner.href("whatsapp");
  const call = owner.href("call");
  const phone = contactCallPhone(owner.numbers?.phone);
  const landline = landlineDisplay(owner.numbers?.phone);
  return (
    <Dialog open={owner.sheetOpen} onOpenChange={owner.setSheetOpen}>
      <DialogContent className={cn("sm:max-w-sm", contentClassName)}>
        <DialogHeader>
          <DialogTitle>Contact {name}</DialogTitle>
          <DialogDescription>
            {owner.numbers
              ? "Tap to open WhatsApp or call."
              : owner.busy
                ? "Getting the number…"
                : "The number didn't load."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {owner.error ? (
            <p role="alert" className="text-sm text-destructive">
              {owner.error}
            </p>
          ) : null}
          {whatsapp ? (
            <Button className="w-full gap-2" size="lg" asChild>
              <a
                href={whatsapp}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                data-contact-untracked
              >
                <WhatsAppBrandIcon className="h-4 w-4 shrink-0" />
                WhatsApp {owner.numbers?.whatsapp}
              </a>
            </Button>
          ) : null}
          {call && phone ? (
            <Button variant="outline" className="w-full gap-2" size="lg" asChild>
              <a href={call} data-contact-untracked>
                <Phone className="h-4 w-4" aria-hidden="true" />
                {landline ? `Call (landline) ${landline}` : `Call ${phone}`}
              </a>
            </Button>
          ) : null}
          {!owner.numbers ? (
            <Button
              className="w-full gap-2"
              size="lg"
              disabled={owner.busy !== null}
              onClick={() => owner.reach(revealable?.whatsapp ? "whatsapp" : "call")}
            >
              {owner.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {owner.busy ? "Getting the number…" : "Try again"}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The post's reveal target and chat words, from its contact config. */
export function reachTarget(config: {
  reportTargetType: string;
  targetId: string;
}): RevealTarget | null {
  const type = config.reportTargetType;
  return type === "listing" || type === "business" || type === "promotion"
    ? { targetType: type, targetId: config.targetId }
    : null;
}
