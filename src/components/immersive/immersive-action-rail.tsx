"use client";

import { Check, Eye, Flag, Loader2, MapPin, MessageSquare, Phone, Share2 } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { ContentLikeButton } from "@/components/listings/content-like-button";
import { useSharePost } from "@/components/immersive/use-share-post";
import { ContentEnquiryAction } from "@/components/listings/content-enquiry-action";
import { feedContactConfig } from "@/components/listings/contact-action-configs";
import {
  ReachSheet,
  reachTarget,
  useReachOwner,
  type ReachChannel,
} from "@/components/contact/reach-owner";
import { ReportDialog } from "@/components/shared/report-dialog";
import { primaryContact } from "@/lib/feed/primary-contact";
import type { FeedSlide } from "@/lib/feed/types";
import { formatCompactCount } from "@/lib/utils/format";

const CIRCLE =
  "flex h-12 w-12 items-center justify-center rounded-full border border-[color:var(--viewer-border)] bg-[var(--viewer-surface)] text-[color:var(--viewer-foreground)] transition-colors duration-200";

const RAIL_LINK =
  "viewer-rail-action group flex flex-col items-center gap-1.5 rounded-full focus-visible:outline-none";
const RING =
  "group-hover:bg-[var(--viewer-hover)] group-focus-visible:ring-2 group-focus-visible:ring-[color:var(--viewer-accent)] group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[var(--viewer-background)]";

/**
 * Beside the stage: views, like, then WhatsApp, Call and Enquire (each the
 * owner offers), the owner's map link (only when they added one), share and report.
 */
export function ImmersiveActionRail({
  slide,
  views,
  active,
  analytics = true,
}: {
  slide: FeedSlide;
  views: number;
  active: boolean;
  analytics?: boolean;
}) {
  const { share, copied, shareCount, sharing, shareError } = useSharePost(slide, analytics);
  // Every way to reach the poster that they offer: WhatsApp, Call, then Enquire.
  const contacts = [primaryContact(slide, "call"), primaryContact(slide, "whatsapp")].filter(
    (contact) => contact !== null
  );
  const config = feedContactConfig(slide);
  // A private seller's WhatsApp or Call opens the chat or shows the number on the click.
  const reach = useReachOwner(reachTarget(config), {
    armed: active && contacts.some((contact) => contact.kind === "reveal"),
    shareTitle: config.shareTitle,
    sharePath: config.sharePath,
  });
  return (
    <div
      className="viewer-actions flex flex-col items-center gap-4 pb-1"
      role="group"
      aria-label="Post actions"
    >
      {/* First, in the same circle as the others; not a button: views only count. */}
      <div className="viewer-rail-action flex flex-col items-center gap-1.5">
        <span className={CIRCLE} aria-hidden="true">
          <Eye className="h-5 w-5" />
        </span>
        <span
          className="text-xs font-semibold tabular-nums text-[color:var(--viewer-muted)]"
          aria-hidden="true"
        >
          {formatCompactCount(views)}
        </span>
        <span className="viewer-action-label" aria-hidden="true">
          Views
        </span>
        <span className="sr-only">
          {views} {views === 1 ? "view" : "views"}
        </span>
      </div>
      <ContentLikeButton
        key={slide.key}
        variant="rail"
        className="viewer-rail-action"
        targetId={slide.id}
        targetType={slide.targetType}
        initialLikeCount={slide.engagement.likes}
        initialLiked={slide.engagement.viewerHasLiked}
      />

      {contacts.map((contact) => {
        const whatsapp =
          contact.kind === "whatsapp" || (contact.kind === "reveal" && contact.via === "whatsapp");
        const label = whatsapp ? "WhatsApp" : "Call";
        const channel: ReachChannel = whatsapp ? "whatsapp" : "call";
        const href = contact.kind === "reveal" ? reach.href(channel) : contact.href;
        const inner = (
          <>
            <span className={`${CIRCLE} ${RING}`} aria-hidden="true">
              {reach.busy === channel ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : whatsapp ? (
                <WhatsAppIcon className="h-6 w-6 text-[#25D366]" />
              ) : (
                <Phone className="h-5 w-5" />
              )}
            </span>
            <span className="viewer-action-label" aria-hidden="true">
              {label}
            </span>
          </>
        );
        // A private seller's number: fetched on the click, then WhatsApp opens.
        return !href ? (
          <button
            key={label}
            type="button"
            onClick={() => reach.reach(channel)}
            className={RAIL_LINK}
            aria-label={`${label} ${slide.owner.name}`}
            aria-busy={reach.busy === channel}
            data-contact-action={whatsapp ? "whatsapp_click" : "phone_click"}
            tabIndex={active ? 0 : -1}
          >
            {inner}
          </button>
        ) : (
          <a
            key={label}
            href={href}
            {...(whatsapp ? { target: "_blank", rel: "noopener noreferrer nofollow ugc" } : {})}
            className={RAIL_LINK}
            aria-label={
              !whatsapp && href.startsWith("tel:")
                ? `Call ${slide.owner.name} on ${href.slice(4)}`
                : `WhatsApp ${slide.owner.name}`
            }
            tabIndex={active ? 0 : -1}
          >
            {inner}
          </a>
        );
      })}

      {contacts.some((contact) => contact.kind === "reveal") ? (
        <ReachSheet
          owner={reach}
          name={slide.owner.name}
          revealable={slide.contact.revealable ?? null}
        />
      ) : null}

      {slide.contact.showMessageButton ? (
        <ContentEnquiryAction
          config={feedContactConfig(slide)}
          renderTrigger={(open) => (
            <button
              type="button"
              onClick={open}
              className={RAIL_LINK}
              aria-label="Send a private enquiry"
              tabIndex={active ? 0 : -1}
            >
              <span className={`${CIRCLE} ${RING}`} aria-hidden="true">
                <MessageSquare className="h-5 w-5" />
              </span>
              <span className="viewer-action-label" aria-hidden="true">
                Enquire
              </span>
            </button>
          )}
        />
      ) : null}

      {slide.mapUrl ? (
        <a
          href={slide.mapUrl}
          data-contact-action="directions_click"
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className="viewer-rail-action group flex flex-col items-center gap-1.5 rounded-full focus-visible:outline-none"
          aria-label={`Open ${slide.title} in maps`}
          tabIndex={active ? 0 : -1}
        >
          <span
            className={`${CIRCLE} group-hover:bg-[var(--viewer-hover)] group-focus-visible:ring-2 group-focus-visible:ring-[color:var(--viewer-accent)] group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[var(--viewer-background)]`}
          >
            <MapPin className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="viewer-action-label" aria-hidden="true">
            Directions
          </span>
        </a>
      ) : null}
      <button
        type="button"
        disabled={sharing}
        onClick={share}
        className="viewer-rail-action group flex flex-col items-center gap-1.5 rounded-full focus-visible:outline-none"
        aria-label={copied ? "Link copied" : "Share this post"}
        tabIndex={active ? 0 : -1}
      >
        <span
          className={`${CIRCLE} group-hover:bg-[var(--viewer-hover)] group-focus-visible:ring-2 group-focus-visible:ring-[color:var(--viewer-accent)] group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[var(--viewer-background)]`}
        >
          {copied ? (
            <Check className="h-5 w-5 text-[color:var(--viewer-positive)]" aria-hidden="true" />
          ) : (
            <Share2 className="h-5 w-5" aria-hidden="true" />
          )}
        </span>
        <span
          className="text-xs font-semibold tabular-nums text-[color:var(--viewer-muted)]"
          aria-hidden="true"
        >
          {shareCount === null ? "—" : formatCompactCount(shareCount)}
        </span>
        <span className="sr-only">
          {shareCount === null ? "Share total unavailable" : `${shareCount} recorded shares`}
        </span>
        <span className="viewer-action-label" aria-hidden="true">
          Share
        </span>
      </button>
      <ReportDialog
        targetId={slide.id}
        targetType={slide.targetType}
        targetName={slide.title}
        trigger={
          <button
            type="button"
            className={`${RAIL_LINK} viewer-report-action`}
            aria-label="Report this post"
            tabIndex={active ? 0 : -1}
          >
            <span className={`${CIRCLE} ${RING}`} aria-hidden="true">
              <Flag className="h-5 w-5" />
            </span>
            <span className="viewer-action-label" aria-hidden="true">
              Report
            </span>
          </button>
        }
      />

      <span
        className={
          shareError
            ? "pointer-events-none absolute bottom-2 right-2 z-20 max-w-xs rounded-xl border border-[color:var(--viewer-border)] bg-[var(--viewer-surface)] px-4 py-3 text-sm text-[color:var(--viewer-muted)] shadow-lg"
            : "sr-only"
        }
        aria-live="polite"
      >
        {shareError ?? (copied ? "Link copied" : "")}
      </span>
    </div>
  );
}
