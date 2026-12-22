"use client";
import dynamic from "next/dynamic";
import {
  Globe,
  CalendarCheck,
  Ticket,
  MessageSquare,
  Phone,
  ShoppingBag,
  Smartphone,
} from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { MobileButtonRow } from "@/components/ui/sticky-mobile-bar";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import type { ListingDetailRecord } from "@/components/listings/listing-detail-content";
import type { PromotionDetailRecord } from "@/components/listings/promotion-detail-content";
import {
  presentBusinessSlide,
  presentEventSlide,
  presentListingSlide,
} from "@/lib/feed/presenters";
import { IMMERSIVE_MIN_WIDTH_QUERY } from "@/lib/feed/session";
const previewIcons = {
  whatsapp: WhatsAppIcon,
  call: Phone,
  website: Globe,
  enquiry: MessageSquare,
  tickets: Ticket,
  order: ShoppingBag,
  booking: CalendarCheck,
  app: Smartphone,
  follow: Globe,
};
const DraftSlide = dynamic(
  () => import("@/components/immersive/immersive-viewer").then((m) => m.DraftSlide),
  { ssr: false }
);
export function CardPreview({ children }: { children: ReactNode }) {
  return (
    <div className="surface-card space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold">Card preview</p>
        <p className="text-xs text-muted-foreground">Updates as you type.</p>
      </div>
      <div inert className="pointer-events-none mx-auto max-w-[min(280px,40dvh)]">
        {children}
      </div>
    </div>
  );
}
export function EditColumns({ card, children }: { card: ReactNode; children: ReactNode }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
      <div className="min-w-0 space-y-5">{children}</div>
      <aside className="sticky top-24 hidden lg:block">
        <CardPreview>{card}</CardPreview>
      </aside>
    </div>
  );
}
type DetailProps =
  | { business: BusinessDetailRecord }
  | { promotion: PromotionDetailRecord }
  | { listing: ListingDetailRecord };
export function ProfilePreview({ children }: { children: ReactElement<DetailProps> }) {
  const [desktop, setDesktop] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY);
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener?.("change", update);
    const card = host.current?.closest("main")?.querySelector<HTMLElement>("aside.sticky");
    const watcher =
      card && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(([entry]) => {
            card.style.visibility = entry.isIntersecting ? "hidden" : "";
          })
        : null;
    if (host.current) watcher?.observe(host.current);
    return () => {
      if (card) card.style.visibility = "";
      watcher?.disconnect();
      query.removeEventListener?.("change", update);
    };
  }, []);
  const record = children.props;
  const owner = { display_name: "You", has_phone: true, account_verification_status: "verified" };
  const counts = { views: 0, likes: 0, viewerHasLiked: false };
  const slide =
    "business" in record
      ? presentBusinessSlide(record.business, owner, [], counts)
      : "promotion" in record
        ? presentEventSlide(record.promotion, owner, null, counts)
        : presentListingSlide(record.listing, owner, counts);
  return (
    <div data-profile-preview ref={host} className="min-w-0 pb-4 [overflow-wrap:anywhere]">
      {desktop ? (
        <DraftSlide slide={slide} />
      ) : (
        <>
          {children}
          {slide.mainAction && (
            <div
              className="sticky bottom-0 z-10 -mx-2 rounded-2xl bg-background p-1.5 shadow-lg"
              inert
            >
              <MobileButtonRow>
                {[slide.mainAction, ...(slide.otherActions ?? [])].map(({ action, label }, i) => {
                  const Icon = previewIcons[action];
                  return (
                    <span
                      key={action}
                      className={
                        "flex items-center justify-center rounded-3xl font-semibold " +
                        (i === 0
                          ? action === "whatsapp"
                            ? "bg-green-500 text-white"
                            : "bg-primary text-primary-foreground"
                          : "border bg-background")
                      }
                    >
                      <Icon className="size-4" aria-hidden />
                      {label}
                    </span>
                  );
                })}
              </MobileButtonRow>
            </div>
          )}
        </>
      )}
    </div>
  );
}
