"use client";
import dynamic from "next/dynamic";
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
              className="sticky bottom-0 z-10 flex items-center gap-2 rounded-xl bg-background p-2 shadow-lg"
              inert
            >
              {[slide.mainAction, ...(slide.otherActions ?? [])].map((item, i) => (
                <span
                  className={
                    i === 0
                      ? "flex-1 rounded-full bg-primary px-3 py-3 text-center text-sm font-semibold text-primary-foreground"
                      : "rounded-full border px-2 py-3 text-center text-xs"
                  }
                  key={item.action}
                >
                  {item.label}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
