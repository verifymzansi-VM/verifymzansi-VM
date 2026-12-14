"use client";

import { useState, type ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { ContentContactActions } from "@/components/listings/content-contact-actions";
import { feedContactConfig } from "@/components/listings/contact-action-configs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FeedSlide } from "@/lib/feed/types";
import { cn } from "@/lib/utils";

/**
 * A private seller's number is never in the feed. Their WhatsApp or Call
 * button opens this sheet in place (the video pauses), which fetches the
 * number at once, behind the same quiet check as the post page, and then
 * offers WhatsApp and Call with the number. The viewer never leaves the video.
 */
export function ContactRevealSheet({
  slide,
  contentClassName,
  renderTrigger,
}: {
  slide: FeedSlide;
  contentClassName?: string;
  renderTrigger: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const revealable = slide.contact.revealable ?? null;
  return (
    <>
      {renderTrigger(() => setOpen(true))}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={cn("sm:max-w-md", contentClassName)}>
          <DialogHeader>
            <DialogTitle>Contact {slide.owner.name}</DialogTitle>
            <DialogDescription>
              The number appears after a quick check that keeps it safe from spam. Then tap WhatsApp
              or Call.
            </DialogDescription>
          </DialogHeader>
          {open ? (
            <ContentContactActions
              phone={null}
              whatsapp={null}
              showPhoneButton={Boolean(revealable?.phone)}
              showMessageButton={false}
              config={feedContactConfig(slide)}
              messageIcon={MessageSquare}
              showShare={false}
              revealable={revealable}
              autoReveal
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
