import "server-only";
import type { FoundationPublicApi } from "./public-api";
import { readRestoredPublicDetail } from "./marketplace-read";
import { describeListingPrice } from "../presentation/listing-price";
import { formatTourismPriceFrom } from "../presentation/business-facts";
import { formatZARShort } from "../utils/format";
import { socialDownloadName } from "../admin/social-sharing";

/**
 * What the staff social sharing tool needs to post one shared post on our own
 * accounts (approved by the owner on 6 December 2026): the photos and videos
 * its public page shows, each downloadable from this site, and the facts of
 * its caption (city and price, as the page words them). Read through the
 * public post read only, so it never holds the poster's phone, ID, address or
 * contact details.
 */
export type SocialShareFile = {
  kind: "photo" | "video";
  /** 1, 2, 3… within its kind. */
  position: number;
  /** Same-origin address (the media route), for the preview. */
  href: string;
  /** A fresh staff and consent check is required for each attachment. */
  objectKey: string;
  downloadHref: string;
  downloadName: string;
  width: number | null;
  height: number | null;
};
export type SocialShareKit = {
  title: string;
  city: string | null;
  price: string | null;
  photos: SocialShareFile[];
  videos: SocialShareFile[];
};

const MEDIA_ROUTE = "/api/media/serve/";

/** The price as the post's public page words it, or null when it shows none
 * or "Price on request". */
function priceLabel(detail: NonNullable<Awaited<ReturnType<typeof readRestoredPublicDetail>>>) {
  if (detail.kind === "listing") {
    const price = describeListingPrice({
      category: detail.category,
      price_cents: detail.price_cents === null ? null : Number(detail.price_cents),
      price_mode: detail.price_mode,
    });
    return price.kind === "none" ? null : price.label;
  }
  const data = detail.frontend?.data ?? {};
  if (detail.kind === "event") {
    const cents = data.ticket_price_cents;
    if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0) return null;
    return cents === 0 ? "Free" : formatZARShort(cents);
  }
  const details = data.category_details;
  return details && typeof details === "object" && !Array.isArray(details)
    ? formatTourismPriceFrom(details as Record<string, unknown>)
    : null;
}

/** The post's kit, or null when the post is no longer public. */
export async function readSocialShareKit(
  api: FoundationPublicApi,
  postId: string
): Promise<SocialShareKit | null> {
  const detail = await readRestoredPublicDetail(api, postId, {
    withContactChannels: false,
    withEngagement: false,
  });
  if (!detail) return null;
  const images = detail.media
    .filter((row) => row.kind === "image" && row.purpose !== "logo")
    .sort(
      (a, b) =>
        Number(b.purpose === "cover") - Number(a.purpose === "cover") || a.position - b.position
    );
  const videos = detail.media
    .filter((row) => row.kind === "video")
    .sort((a, b) => a.position - b.position);
  const file =
    (kind: SocialShareFile["kind"]) =>
    (row: (typeof detail.media)[number], index: number): SocialShareFile => {
      const downloadName = socialDownloadName(detail.title, kind, index + 1);
      return {
        kind,
        position: index + 1,
        href: `${MEDIA_ROUTE}${row.object_key}`,
        objectKey: row.object_key,
        downloadHref: `/api/admin/social-sharing/download?post=${postId}&file=${row.object_key}`,
        downloadName,
        width: row.width,
        height: row.height,
      };
    };
  return {
    title: detail.title,
    city: detail.locality || null,
    price: priceLabel(detail),
    photos: images.map(file("photo")),
    videos: videos.map(file("video")),
  };
}
