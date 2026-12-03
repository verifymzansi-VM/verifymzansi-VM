"use client";

import { ListingCard } from "@/components/listings/listing-card";
import { PromotionCard } from "@/components/listings/promotion-card";
import type { PromotionType } from "@/types/enums";

/** A public card row as the marketplace read returns it (the fields used here). */
type Row = Record<string, unknown> & { id: string };
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const num = (value: unknown) => (typeof value === "number" ? value : null);
const first = (value: unknown) => (Array.isArray(value) ? text(value[0]) : undefined);

/**
 * An organisation's tagged Market listings and events (checklist item 82),
 * with the same cards as their sections.
 */
export function OrganisationPostGrid({ kind, rows }: { kind: "listings" | "events"; rows: Row[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((row) => {
        const video = first(row.videos);
        const photo = first(row.photos);
        const shared = {
          id: row.id,
          title: text(row.title) ?? "Post",
          imageUrl: video || photo,
          posterUrl: text(row.video_thumbnail) || photo,
          isVideo: Boolean(video),
          province: text(row.location_province) ?? "",
          city: text(row.location_city) ?? "",
          createdAt: text(row.created_at) ?? new Date(0).toISOString(),
          logoUrl: text(row.logo_url) ?? null,
          focalX: num(row.focal_x),
          focalY: num(row.focal_y),
        };
        return kind === "listings" ? (
          <ListingCard
            key={row.id}
            {...shared}
            price={num(row.price_cents) ?? 0}
            priceMode={text(row.price_mode) ?? null}
            negotiable={row.price_negotiable === true}
            category={text(row.category) ?? ""}
            mediaWidth={num(row.media_width)}
            mediaHeight={num(row.media_height)}
          />
        ) : (
          <PromotionCard
            key={row.id}
            {...shared}
            price={num(row.price_cents)}
            negotiable={row.price_negotiable === true}
            promotionType={(text(row.promotion_type) ?? "event") as PromotionType}
            startDate={text(row.start_date)}
            endDate={text(row.end_date)}
          />
        );
      })}
    </div>
  );
}
