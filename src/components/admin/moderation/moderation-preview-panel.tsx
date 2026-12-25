"use client";
import type { NativeContentReview } from "@/lib/admin/native-content-review";
import type { StaffSellerFacts } from "@/lib/foundation/staff-seller-facts";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import { scoreListingQuality } from "@/lib/quality/score-listing";
import { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Clock3,
  CreditCard,
  Mail,
  MapPin,
  Package,
  Phone,
  Play,
  Store,
  Tag,
  Truck,
  User,
  Wrench,
} from "lucide-react";
import { WhatsAppBrandIcon } from "@/components/icons/social-brand-icons";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { VideoWithPoster } from "@/components/ui/video-with-poster";
import { formatZARShort } from "@/lib/utils/format";
import { formatVideoLength, formatVideoLimit } from "@/lib/media/video-length";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { HELD_VIDEO_MESSAGES, type HeldVideoState } from "@/lib/media/video-copies";
import { cn } from "@/lib/utils";
import { getContentEditChanges, type ContentEditChange } from "@/lib/content-edit-diff";
import { PAYMENT_METHOD_LABELS } from "@/lib/forms/business-form";
import { SubmittedDetails, plainCategoryName } from "./submitted-details";
import { LinkedText } from "./linked-text";
import { SellerFacts } from "./seller-facts";
import { LiveRelativeTime } from "./live-relative-time";
import { getListingConditionLabel } from "@/lib/constants/listing-condition";
import {
  hasBusinessDeliveryAvailable,
  PRIMARY_ORDER_CHANNEL_LABELS,
  WALK_IN_POLICY_LABELS,
} from "@/lib/forms/business-type-details";
import type { BusinessDetails } from "@/types/business-details";
import {
  BUSINESS_CATEGORY_LABELS,
  BUSINESS_TYPE_LABELS,
  type BusinessCategory,
  type BusinessType,
} from "@/types/enums";

export interface ModerationItem {
  foundation?: NativeContentReview;
  /** The version the moderator reviewed; approval must match it. */
  updated_at?: string | null;
  id: string;
  title?: string;
  status: string;
  created_at: string;
  category?: string;
  owner_id?: string;
  /** The poster's short public name (claimed posts only). */
  owner_name?: string | null;
  area: string;
  areaLabel: string;
  itemType: string;
  contentType?: "listing" | "business" | "promotion";
  // Extended fields for preview
  description?: string;
  photos?: string[];
  videos?: string[];
  video_thumbnail?: string | null;
  price_cents?: number | null;
  price_negotiable?: boolean;
  /** The listing's condition code, for example "like_new". */
  condition?: string | null;
  /** How the listing is priced: an amount, free or on request. */
  price_mode?: "amount" | "free" | "on_request" | null;
  location_province?: string;
  location_city?: string;
  location_suburb?: string | null;
  location_town?: string | null;
  location_address?: string | null;
  attributes?: Record<string, unknown>;
  contact_methods?: string[];
  buyer_verification_required?: boolean;
  // Storefront fields
  mall_name?: string;
  store_number?: string | null;
  // Business profile fields
  business_name?: string;
  business_type?: BusinessType | string;
  logo_url?: string | null;
  cover_photo?: string | null;
  cover_video?: string | null;
  gallery_photos?: string[] | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  website?: string | null;
  social_links?: Record<string, string> | null;
  operating_hours?: Record<string, string> | null;
  services_offered?: string[] | null;
  payment_methods_accepted?: string[] | null;
  delivery_options?: string[] | null;
  service_areas?: { areas?: string[] } | null;
  map_directions?: string | null;
  business_details?: BusinessDetails | null;
  category_details?: Record<string, unknown> | null;
  event_details?: Record<string, unknown> | null;
  subcategory?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  isEditRequest?: boolean;
  targetId?: string;
  current_snapshot?: Record<string, unknown>;
  change_summary?: ContentEditChange[];
  /** Owner's other recent listings, for duplicate hints. */
  owner_recent_titles?: string[];
  owner_photo_urls?: string[];
  /** Each video's stored length and the post kind's limit (claimed posts only). */
  video_lengths?: { limitSeconds: number; videos: Array<{ seconds: number | null }> };
  /** A video the server still converts, or could not convert: the post cannot be approved yet. */
  video_status?: HeldVideoState;
  /** Copy a post: the post this one was copied from (claimed posts only). */
  copy_facts?: {
    copied_from: { id: string; title: string | null; status: string };
  };
  /** The reviewer's own post (claimed posts only). */
  own_post?: boolean;
  /** The seller's history and social sharing answer (claimed posts only). */
  seller_facts?: StaffSellerFacts;
}

interface ModerationPreviewPanelProps {
  item: ModerationItem;
}

interface ModerationMediaItem {
  url: string;
  isVideo: boolean;
}

function formatEnumLabel(value: string) {
  return value.replace(/_/g, " ");
}

function formatOperatingHourLabel(key: string) {
  switch (key) {
    case "Mon_Fri":
      return "Mon - Fri";
    case "Sat":
      return "Saturday";
    case "Sun":
      return "Sunday";
    case "Public_holidays":
      return "Public holidays";
    default:
      return formatEnumLabel(key);
  }
}

function getBusinessGalleryMedia(item: ModerationItem): ModerationMediaItem[] {
  const media: ModerationMediaItem[] = [];
  const seen = new Set<string>();

  const addImage = (url?: string | null) => {
    if (!url) return;
    const normalized = normalizeMediaUrl(url);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    media.push({ url: normalized, isVideo: false });
  };

  const addVideo = (url?: string | null) => {
    if (!url) return;
    const normalized = normalizeVideoUrl(url);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    media.push({ url: normalized, isVideo: true });
  };

  addImage(item.cover_photo);
  addVideo(item.cover_video);
  (item.gallery_photos ?? []).forEach((photo) => addImage(photo));

  return media;
}

/** Small thumbnail placeholder for videos in the thumbnail strip */
function VideoThumbnailThumb({ firstPhoto }: { firstPhoto?: string }) {
  return firstPhoto ? (
    <div className="relative w-full h-full">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={firstPhoto}
        alt="Video thumbnail"
        className="w-full h-full bg-black object-contain"
        loading="lazy"
        width={80}
        height={80}
      />
      <div className="absolute inset-0 flex items-center justify-center bg-black/30">
        <Play className="h-3.5 w-3.5 text-white fill-white" />
      </div>
    </div>
  ) : (
    <div className="w-full h-full bg-gradient-to-br from-warm-200 to-warm-300 dark:from-warm-700 dark:to-warm-800 flex items-center justify-center">
      <Play className="h-4 w-4 text-muted-foreground" />
    </div>
  );
}

function BusinessInfoCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <p className="mt-1 text-sm font-medium break-words whitespace-pre-wrap">{value}</p>
    </div>
  );
}

function getChangeSummary(item: ModerationItem) {
  if (item.change_summary) return item.change_summary;

  const proposedFields = { ...item } as Record<string, unknown>;
  [
    "area",
    "areaLabel",
    "change_summary",
    "current_snapshot",
    "id",
    "isEditRequest",
    "itemType",
    "owner_id",
    "status",
    "targetId",
    "video_lengths",
    "video_status",
  ].forEach((field) => {
    delete proposedFields[field];
  });

  return getContentEditChanges(item.current_snapshot, proposedFields);
}

function ContentEditChanges({ changes }: { changes: ContentEditChange[] }) {
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200">
          Changed fields
        </p>
        <Badge
          variant="outline"
          className="border-amber-300 bg-white/70 text-amber-950 dark:border-amber-800 dark:bg-black/20 dark:text-amber-200"
        >
          {changes.length} update{changes.length === 1 ? "" : "s"}
        </Badge>
      </div>
      {changes.length === 0 && (
        <div className="rounded-md bg-white/80 p-2 text-xs text-amber-800 dark:bg-black/20 dark:text-amber-200">
          No field-level differences were detected between the current live version and the
          submitted edit. Review the full submitted post details below before approving.
        </div>
      )}
      <div className="space-y-2">
        {changes.map((change) => (
          <div key={change.field} className="rounded-md bg-white/80 p-2 dark:bg-black/20">
            <p className="text-xs font-semibold text-amber-950 dark:text-amber-100">
              {change.label}
            </p>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase text-amber-700 dark:text-amber-300">
                  Current
                </p>
                <p className="mt-0.5 line-clamp-3 break-words text-xs text-amber-900 dark:text-amber-200">
                  {change.before}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase text-amber-700 dark:text-amber-300">
                  Submitted
                </p>
                <p className="mt-0.5 line-clamp-3 break-words text-xs font-medium text-amber-950 dark:text-amber-100">
                  {change.after}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BusinessDetailsSection({ item }: { item: ModerationItem }) {
  const businessType = item.business_type as BusinessType | undefined;
  const details = item.business_details;
  const serviceAreas = item.service_areas?.areas?.filter(Boolean) ?? [];

  if (!businessType || !details) {
    return serviceAreas.length > 0 ? (
      <>
        <Separator />
        <div className="space-y-2">
          <h4 className="text-sm font-semibold flex items-center gap-1.5">
            <Tag className="h-3.5 w-3.5" />
            Business details
          </h4>
          <div className="flex flex-wrap gap-2">
            {serviceAreas.map((area) => (
              <Badge key={area} variant="secondary">
                {area}
              </Badge>
            ))}
          </div>
        </div>
      </>
    ) : null;
  }

  const detailRows: Array<{ label: string; value: string }> = [];
  const detailBadges: Array<{ label: string; values: string[] }> = [];

  switch (businessType) {
    case "mall_store":
      if (details.type === "mall_store") {
        if (details.mall_name) detailRows.push({ label: "Mall", value: details.mall_name });
        if (item.store_number) detailRows.push({ label: "Store number", value: item.store_number });
        if (details.mall_address)
          detailRows.push({ label: "Mall address", value: details.mall_address });
        if (details.floor_or_wing)
          detailRows.push({ label: "Floor / wing", value: details.floor_or_wing });
        if (details.nearest_entrance)
          detailRows.push({ label: "Nearest entrance", value: details.nearest_entrance });
        if (details.parking_notes)
          detailRows.push({ label: "Parking notes", value: details.parking_notes });
        if (details.mall_summary)
          detailRows.push({ label: "Mall information", value: details.mall_summary });
      }
      break;
    case "standalone_shop":
      if (details.type === "standalone_shop") {
        if (details.street_address)
          detailRows.push({ label: "Street address", value: details.street_address });
        if (details.suburb) detailRows.push({ label: "Suburb", value: details.suburb });
        if (details.landmark) detailRows.push({ label: "Landmark", value: details.landmark });
        if (details.walk_in_policy) {
          detailRows.push({
            label: "Walk-in policy",
            value: WALK_IN_POLICY_LABELS[details.walk_in_policy],
          });
        }
      }
      break;
    case "home_business":
      if (details.type === "home_business") {
        if (details.service_suburb)
          detailRows.push({ label: "Service suburb", value: details.service_suburb });
        detailRows.push({
          label: "Appointment required",
          value: details.appointment_required ? "Yes" : "No",
        });
        detailRows.push({
          label: "Customer pickup",
          value: details.customer_pickup_allowed ? "Available" : "Not available",
        });
        if (details.visitor_notes)
          detailRows.push({ label: "Visitor notes", value: details.visitor_notes });
      }
      break;
    case "mobile_service":
      if (details.type === "mobile_service") {
        if (typeof details.travel_radius_km === "number") {
          detailRows.push({
            label: "Travel radius",
            value: `${details.travel_radius_km} km`,
          });
        }
        if (typeof details.callout_fee_from === "number") {
          detailRows.push({
            label: "Callout fee from",
            value: formatZARShort(details.callout_fee_from * 100),
          });
        }
        detailRows.push({
          label: "Emergency callouts",
          value: details.emergency_callouts ? "Available" : "Not available",
        });
        if (serviceAreas.length > 0) {
          detailBadges.push({ label: "Service areas", values: serviceAreas });
        }
      }
      break;
    case "online_only":
      if (details.type === "online_only") {
        if (details.primary_order_channel) {
          detailRows.push({
            label: "Primary order channel",
            value: PRIMARY_ORDER_CHANNEL_LABELS[details.primary_order_channel],
          });
        }
        if (details.order_url) detailRows.push({ label: "Order URL", value: details.order_url });
        if (details.support_response_time) {
          detailRows.push({
            label: "Support response time",
            value: details.support_response_time,
          });
        }
      }
      break;
    case "market_stall":
      if (details.type === "market_stall") {
        if (details.market_name)
          detailRows.push({ label: "Market name", value: details.market_name });
        if (details.stall_label)
          detailRows.push({ label: "Stall label", value: details.stall_label });
        if (details.trading_hours)
          detailRows.push({ label: "Trading hours", value: details.trading_hours });
        if (details.trading_days.length > 0) {
          detailBadges.push({ label: "Trading days", values: details.trading_days });
        }
      }
      break;
  }

  if (detailRows.length === 0 && detailBadges.length === 0) {
    return null;
  }

  return (
    <>
      <Separator />
      <div className="space-y-2">
        <h4 className="text-sm font-semibold flex items-center gap-1.5">
          <Tag className="h-3.5 w-3.5" />
          Business details
        </h4>
        {detailRows.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {detailRows.map((detail) => (
              <div
                key={`${detail.label}-${detail.value}`}
                className="rounded-lg border bg-muted/20 p-3"
              >
                <p className="text-xs text-muted-foreground">{detail.label}</p>
                <p className="mt-1 text-sm font-medium whitespace-pre-wrap break-words">
                  {detail.value}
                </p>
              </div>
            ))}
          </div>
        )}
        {detailBadges.map((group) => (
          <div key={group.label} className="space-y-2">
            <p className="text-xs text-muted-foreground">{group.label}</p>
            <div className="flex flex-wrap gap-2">
              {group.values.map((value) => (
                <Badge key={`${group.label}-${value}`} variant="secondary">
                  {value}
                </Badge>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function BusinessModerationPreview({ item }: ModerationPreviewPanelProps) {
  const allMedia = getBusinessGalleryMedia(item);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeMedia = allMedia[activeIndex];
  const activeUrl = activeMedia?.url || "";
  const isVideo = activeMedia?.isVideo ?? false;
  const posterUrl =
    (item.video_thumbnail ? normalizeMediaUrl(item.video_thumbnail) : undefined) ||
    allMedia.find((media) => !media.isVideo)?.url ||
    undefined;
  const logoUrl = item.logo_url ? normalizeMediaUrl(item.logo_url) : null;
  const coverPhotoUrl = item.cover_photo ? normalizeMediaUrl(item.cover_photo) : null;
  const coverVideoUrl = item.cover_video ? normalizeVideoUrl(item.cover_video) : null;
  const galleryCount = item.gallery_photos?.filter(Boolean).length ?? 0;
  const businessTypeLabel = item.business_type
    ? (BUSINESS_TYPE_LABELS[item.business_type as BusinessType] ??
      formatEnumLabel(item.business_type))
    : null;
  const businessCategoryLabel = item.category
    ? (BUSINESS_CATEGORY_LABELS[item.category as BusinessCategory] ??
      formatEnumLabel(item.category))
    : null;
  const location = [item.location_city, item.location_province].filter(Boolean).join(", ");
  const operatingHoursEntries = Object.entries(item.operating_hours ?? {}).filter(
    ([, value]) => typeof value === "string" && value.trim().length > 0
  );
  const services = item.services_offered?.filter(Boolean) ?? [];
  const paymentMethods = item.payment_methods_accepted?.filter(Boolean) ?? [];
  const deliveryAvailable = hasBusinessDeliveryAvailable(
    item.delivery_options,
    item.business_details
  );
  const editChanges = item.isEditRequest ? getChangeSummary(item) : [];

  function goTo(index: number) {
    if (index >= 0 && index < allMedia.length) {
      setActiveIndex(index);
    }
  }

  return (
    <ScrollArea className="h-full min-h-0">
      <div className="space-y-5 pr-2 sm:pr-4">
        {item.foundation ? (
          <VisitorPreviewLink id={item.id} />
        ) : (
          <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
            Claim to see details.
          </p>
        )}
        {item.isEditRequest && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="font-medium">Edit review</p>
            <p className="mt-1">
              The live business profile stays public with its current approved details until this
              edit is approved.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="rounded-md bg-white/70 p-2 dark:bg-black/20">
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  Current live version
                </p>
                <p className="mt-1 font-medium">
                  {typeof item.current_snapshot?.business_name === "string"
                    ? item.current_snapshot.business_name
                    : "Untitled business"}
                </p>
                {typeof item.current_snapshot?.description === "string" && (
                  <p className="mt-1 line-clamp-3 text-xs text-amber-800 dark:text-amber-200">
                    {item.current_snapshot.description}
                  </p>
                )}
              </div>
              <div className="rounded-md bg-white/70 p-2 dark:bg-black/20">
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  Proposed edit
                </p>
                <p className="mt-1 font-medium">
                  {item.business_name || item.title || "Untitled business"}
                </p>
                {item.description && (
                  <p className="mt-1 line-clamp-3 text-xs text-amber-800 dark:text-amber-200">
                    {item.description}
                  </p>
                )}
              </div>
            </div>
            <ContentEditChanges changes={editChanges} />
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold">Business media</h4>
              <p className="text-xs text-muted-foreground">
                Photos, promo video, and brand logo exactly as submitted for review.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-1.5">
              {coverPhotoUrl && <Badge variant="secondary">Cover photo</Badge>}
              {coverVideoUrl && <Badge variant="secondary">Promo video</Badge>}
              {galleryCount > 0 && (
                <Badge variant="secondary">
                  {galleryCount} gallery photo{galleryCount > 1 ? "s" : ""}
                </Badge>
              )}
              {logoUrl && <Badge variant="outline">Logo</Badge>}
            </div>
          </div>

          {allMedia.length === 0 && !logoUrl && !item.foundation ? (
            <p className="rounded-xl border border-dashed bg-muted/20 p-4 text-sm text-muted-foreground">
              Media hidden until you claim
            </p>
          ) : allMedia.length === 0 && !logoUrl ? (
            <div
              className="rounded-xl border border-dashed bg-muted/20 p-4"
              data-testid="business-media-empty-state"
            >
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-background p-2 shadow-sm">
                  <Store className="h-5 w-5 text-muted-foreground" />
                </div>
                <div className="space-y-3">
                  <div>
                    <p className="text-sm font-medium">No business visuals submitted</p>
                    <p className="text-sm text-muted-foreground">
                      There are no photos, promo video, or logo for this business yet.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">No cover photo</Badge>
                    <Badge variant="outline">No promo video</Badge>
                    <Badge variant="outline">No gallery photos</Badge>
                    <Badge variant="outline">No logo</Badge>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_132px]">
              {allMedia.length > 0 ? (
                <div className="space-y-2">
                  <div className="relative group rounded-lg overflow-hidden bg-muted">
                    <div className="aspect-video relative">
                      {isVideo ? (
                        <VideoWithPoster
                          key={activeUrl}
                          src={activeUrl}
                          posterUrl={posterUrl}
                          mediaFit="contain"
                          controls
                          playsInline
                          className="w-full h-full rounded-lg"
                          wrapperClassName="w-full h-full"
                        />
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={activeUrl}
                          alt={`${item.title ?? item.business_name ?? "Business"} - image ${activeIndex + 1}`}
                          className="absolute inset-0 w-full h-full bg-black object-contain"
                        />
                      )}

                      {allMedia.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => goTo(activeIndex - 1)}
                            disabled={activeIndex === 0}
                            className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                            aria-label="Previous image"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => goTo(activeIndex + 1)}
                            disabled={activeIndex === allMedia.length - 1}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                            aria-label="Next image"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {allMedia.length > 1 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
                      {allMedia.map((media, index) => (
                        <button
                          key={`${media.url}-${index}`}
                          type="button"
                          onClick={() => setActiveIndex(index)}
                          className={cn(
                            "relative flex-shrink-0 w-14 h-14 rounded-md overflow-hidden border-2 transition-all",
                            index === activeIndex
                              ? "border-brand-green ring-1 ring-brand-green/20"
                              : "border-transparent opacity-60 hover:opacity-100"
                          )}
                        >
                          {media.isVideo ? (
                            <VideoThumbnailThumb firstPhoto={posterUrl} />
                          ) : (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={media.url}
                              alt={`Thumbnail ${index + 1}`}
                              className="w-full h-full bg-black object-contain"
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="self-start rounded-xl border border-dashed bg-muted/30 px-4 py-6">
                  <div className="flex items-center gap-3">
                    <div className="rounded-full bg-background p-2 shadow-sm">
                      <Store className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">No business media submitted</p>
                      <p className="text-sm text-muted-foreground">
                        Moderation can continue with the profile details below.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div
                className="self-start rounded-xl border bg-muted/20 p-3"
                data-testid="business-logo-panel"
              >
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Brand logo
                </p>
                {logoUrl ? (
                  <div className="mt-3 rounded-lg border bg-background p-3">
                    <div className="relative aspect-square overflow-hidden rounded-md">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={logoUrl}
                        alt={`${item.business_name ?? item.title ?? "Business"} logo`}
                        className="absolute inset-0 h-full w-full object-contain"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 rounded-lg border border-dashed bg-background px-3 py-6 text-center">
                    <Store className="mx-auto h-5 w-5 text-muted-foreground" />
                    <p className="mt-2 text-xs text-muted-foreground">No logo submitted</p>
                  </div>
                )}
              </div>
            </div>
          )}
          <VideoLengthNote lengths={item.video_lengths} />
          <HeldVideoNote status={item.video_status} />
        </div>

        <div className="space-y-3">
          <div className="space-y-2">
            <h3 className="text-lg font-semibold font-display">
              {item.business_name || item.title || `Business ${item.id.slice(0, 8)}`}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{item.itemType}</Badge>
              <Badge variant="secondary">{item.areaLabel}</Badge>
              {businessTypeLabel && <Badge variant="outline">{businessTypeLabel}</Badge>}
              {businessCategoryLabel && <Badge variant="secondary">{businessCategoryLabel}</Badge>}
            </div>
          </div>

          {(location || item.store_number) && (
            <div className="grid gap-2 sm:grid-cols-2">
              {location && (
                <BusinessInfoCard
                  icon={<MapPin className="h-3.5 w-3.5" />}
                  label="Location"
                  value={location}
                />
              )}
              {item.store_number && item.store_number !== "N/A" && (
                <BusinessInfoCard
                  icon={<Store className="h-3.5 w-3.5" />}
                  label="Store number"
                  value={item.store_number}
                />
              )}
            </div>
          )}
        </div>

        {item.description && (
          <div className="space-y-1.5">
            <h4 className="text-sm font-semibold">Description</h4>
            <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">
              <LinkedText text={item.description} />
            </p>
          </div>
        )}

        <SubmittedDetails item={{ ...item, contentType: "business" }} />

        {(item.phone || item.whatsapp || item.email) && (
          <>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Contact &amp; links</h4>
              <div className="grid gap-2">
                {item.phone && (
                  <BusinessInfoCard
                    icon={<Phone className="h-3.5 w-3.5" />}
                    label="Phone"
                    value={item.phone}
                  />
                )}
                {item.whatsapp && (
                  <BusinessInfoCard
                    icon={<WhatsAppBrandIcon className="h-3.5 w-3.5" />}
                    label="WhatsApp"
                    value={item.whatsapp}
                  />
                )}
                {item.email && (
                  <BusinessInfoCard
                    icon={<Mail className="h-3.5 w-3.5" />}
                    label="Email"
                    value={item.email}
                  />
                )}
              </div>
            </div>
          </>
        )}

        {operatingHoursEntries.length > 0 && (
          <>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5" />
                Operating hours
              </h4>
              <div className="grid gap-2 sm:grid-cols-2">
                {operatingHoursEntries.map(([key, value]) => (
                  <div key={key} className="rounded-lg border bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">{formatOperatingHourLabel(key)}</p>
                    <p className="mt-1 text-sm font-medium">{value}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {services.length > 0 && (
          <>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Wrench className="h-3.5 w-3.5" />
                Services offered
              </h4>
              <div className="flex flex-wrap gap-2">
                {services.map((service) => (
                  <Badge key={service} variant="secondary">
                    {service}
                  </Badge>
                ))}
              </div>
            </div>
          </>
        )}

        {(paymentMethods.length > 0 || deliveryAvailable) && (
          <>
            <Separator />
            <div className="grid gap-4 sm:grid-cols-2">
              {paymentMethods.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5" />
                    Payment methods
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {paymentMethods.map((method) => (
                      <Badge key={method} variant="outline">
                        {PAYMENT_METHOD_LABELS[method as keyof typeof PAYMENT_METHOD_LABELS] ??
                          formatEnumLabel(method)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              {deliveryAvailable && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5">
                    <Truck className="h-3.5 w-3.5" />
                    Delivery
                  </h4>
                  <Badge variant="outline">Available</Badge>
                </div>
              )}
            </div>
          </>
        )}

        <BusinessDetailsSection item={item} />

        <Separator />
        <div className="space-y-1.5">
          <h4 className="text-sm font-semibold flex items-center gap-1.5">
            <User className="h-3.5 w-3.5" />
            Account
          </h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {item.owner_name && (
              <BusinessInfoCard
                icon={<User className="h-3.5 w-3.5" />}
                label="Posted by"
                value={item.owner_name}
              />
            )}
            <BusinessInfoCard
              icon={<Package className="h-3.5 w-3.5" />}
              label="Submitted"
              value={<LiveRelativeTime date={item.created_at} />}
            />
            {item.map_directions && (
              <BusinessInfoCard
                icon={<MapPin className="h-3.5 w-3.5" />}
                label="Map directions"
                value={item.map_directions}
              />
            )}
          </div>
          <SellerFacts item={item} />
        </div>
      </div>
    </ScrollArea>
  );
}

function isBusinessModerationItem(item: ModerationItem) {
  // Every owner row carries business_name (the title), so the kind decides.
  if (item.contentType) return item.contentType === "business";
  return (
    item.area === "MZANSI_BUSINESS" ||
    item.itemType.toLowerCase().includes("business") ||
    Boolean(item.business_name || item.business_type)
  );
}

/** Advisory only: explains weaknesses; never auto-rejects. */
/** Finding 271: the claimed post as visitors will see it, for staff only. */
function VisitorPreviewLink({ id }: { id: string }) {
  return (
    <a
      href={`/admin/moderation/preview/${id}`}
      target="_blank"
      rel="noopener"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-link underline-offset-2 hover:underline"
    >
      <Eye className="h-4 w-4" aria-hidden="true" />
      View as visitors will see it
    </a>
  );
}

function QualitySummary({ score, issues }: ReturnType<typeof scoreListingQuality>) {
  const tone =
    score >= 80
      ? "border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40"
      : score >= 50
        ? "border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40"
        : "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/40";
  return (
    <div
      className={`rounded-lg border p-3 text-sm text-foreground ${tone}`}
      data-testid="quality-summary"
    >
      <p className="font-medium">Listing quality {score} / 100</p>
      {issues.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
          {issues.map((issue) => (
            <li key={issue.code}>
              {issue.severity === "review" ? "Review: " : ""}
              {issue.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs">No issues found.</p>
      )}
    </div>
  );
}

/** A video the server still converts (approval waits for it), or could not convert. */
function HeldVideoNote({ status }: { status: ModerationItem["video_status"] }) {
  if (!status) return null;
  return (
    <p
      role="status"
      className="text-xs font-medium text-amber-700 dark:text-amber-300"
      data-testid="held-video-note"
    >
      {HELD_VIDEO_MESSAGES[status]}
    </p>
  );
}

/** Each video's stored length next to the post kind's limit. */
function VideoLengthNote({ lengths }: { lengths: ModerationItem["video_lengths"] }) {
  if (!lengths || lengths.videos.length === 0) return null;
  return (
    <div className="space-y-0.5" data-testid="video-length-note">
      {lengths.videos.map((video, i) => (
        <p key={i} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {lengths.videos.length > 1 ? `Video ${i + 1} length: ` : "Video length: "}
            <span className="font-medium text-foreground">
              {video.seconds === null ? "not recorded" : formatVideoLength(video.seconds)}
            </span>
            {` (limit ${formatVideoLimit(lengths.limitSeconds)})`}
          </span>
        </p>
      ))}
    </div>
  );
}

/** Copy a post: where the post was copied from. */
function CopyFactsNotice({ facts }: { facts: NonNullable<ModerationItem["copy_facts"]> }) {
  const source = facts.copied_from;
  return (
    <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <span className="font-medium">Copied from </span>
      {source.status === "deleted" ? (
        <span className="text-muted-foreground">a post that has since been deleted</span>
      ) : (
        <>
          {/* Only a live post has a public page to open. */}
          {source.status === "live" ? (
            <a
              href={`/listing/${source.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-2"
            >
              {source.title || "Untitled post"}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <span className="font-medium">{source.title || "Untitled post"}</span>
          )}
          <span className="text-muted-foreground"> ({formatEnumLabel(source.status)})</span>
        </>
      )}
    </p>
  );
}

export function ModerationPreviewPanel({ item }: ModerationPreviewPanelProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  const currentTitle =
    typeof item.current_snapshot?.title === "string"
      ? item.current_snapshot.title
      : typeof item.current_snapshot?.business_name === "string"
        ? item.current_snapshot.business_name
        : null;
  const currentDescription =
    typeof item.current_snapshot?.description === "string"
      ? item.current_snapshot.description
      : null;
  const currentPrice =
    typeof item.current_snapshot?.price_cents === "number"
      ? item.current_snapshot.price_cents
      : null;
  const editChanges = item.isEditRequest ? getChangeSummary(item) : [];

  if (isBusinessModerationItem(item)) {
    return <BusinessModerationPreview item={item} />;
  }

  const allMedia: ModerationMediaItem[] = [
    ...((item.photos ?? []).filter(Boolean).map((url) => ({
      url: normalizeMediaUrl(url),
      isVideo: false,
    })) satisfies ModerationMediaItem[]),
    ...((item.videos ?? []).filter(Boolean).map((url) => ({
      url: normalizeVideoUrl(url),
      isVideo: true,
    })) satisfies ModerationMediaItem[]),
  ];
  // Use video_thumbnail if available, then fall back to first photo
  const firstPhotoUrl =
    (item.video_thumbnail ? normalizeMediaUrl(item.video_thumbnail) : undefined) ||
    allMedia.find((media) => !media.isVideo)?.url ||
    undefined;

  const activeMedia = allMedia[activeIndex];
  const activeUrl = activeMedia?.url || "";
  const isVideo = activeMedia?.isVideo ?? false;

  function goTo(index: number) {
    if (index >= 0 && index < allMedia.length) {
      setActiveIndex(index);
    }
  }

  const attributes = item.attributes ?? {};
  const condition = getListingConditionLabel(
    item.condition ?? (typeof attributes.condition === "string" ? attributes.condition : null)
  );

  const locationParts = [
    item.location_address,
    item.location_suburb,
    item.location_town,
    item.location_city,
    item.location_province,
  ].filter(Boolean);

  // Finding 267: an unclaimed row is a summary (no media, no body), so it is
  // not scored. Finding 270: a price is expected only when the poster chose
  // an amount, as on the posting form (create-listing page, Final check).
  const quality = item.foundation
    ? scoreListingQuality({
        title: item.title,
        description: item.description,
        priceCents: item.price_cents,
        priceExpected:
          item.contentType === "listing" &&
          (item.price_mode === "amount" || item.category === "jobs_services"),
        category: item.category,
        location: item.location_city,
        photos: item.photos,
        videoCount: item.videos?.length ?? 0,
        recentOwnerTitles: item.owner_recent_titles,
        ownerPhotoUrls: item.owner_photo_urls,
      })
    : null;

  return (
    <div className="h-full min-h-0 overflow-auto">
      <div className="space-y-5 pr-4">
        {quality ? (
          <QualitySummary score={quality.score} issues={quality.issues} />
        ) : (
          <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
            Claim to see details.
          </p>
        )}
        {item.foundation && <VisitorPreviewLink id={item.id} />}
        {item.copy_facts ? <CopyFactsNotice facts={item.copy_facts} /> : null}
        {item.isEditRequest && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="font-medium">Edit review</p>
            <p className="mt-1">
              The live post stays public with its current approved details until this edit is
              approved.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="rounded-md bg-white/70 p-2 dark:bg-black/20">
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  Current live version
                </p>
                <p className="mt-1 font-medium">{currentTitle || "Untitled post"}</p>
                {currentPrice != null && (
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    {formatZARShort(currentPrice)}
                  </p>
                )}
                {currentDescription && (
                  <p className="mt-1 line-clamp-3 text-xs text-amber-800 dark:text-amber-200">
                    {currentDescription}
                  </p>
                )}
              </div>
              <div className="rounded-md bg-white/70 p-2 dark:bg-black/20">
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  Proposed edit
                </p>
                <p className="mt-1 font-medium">{item.title || "Untitled post"}</p>
                {item.price_cents != null && (
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    {formatZARShort(item.price_cents)}
                  </p>
                )}
                {item.description && (
                  <p className="mt-1 line-clamp-3 text-xs text-amber-800 dark:text-amber-200">
                    {item.description}
                  </p>
                )}
              </div>
            </div>
            <ContentEditChanges changes={editChanges} />
          </div>
        )}

        {/* ── Media Gallery ─────────────────────────── */}
        {allMedia.length > 0 ? (
          <div className="space-y-2">
            <div className="relative group rounded-lg overflow-hidden bg-muted">
              <div className="aspect-video relative">
                {isVideo ? (
                  <VideoWithPoster
                    key={activeUrl}
                    src={activeUrl}
                    posterUrl={firstPhotoUrl}
                    mediaFit="contain"
                    controls
                    playsInline
                    className="w-full h-full rounded-lg"
                    wrapperClassName="w-full h-full"
                  />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={activeUrl}
                    alt={`${item.title ?? "Item"} - image ${activeIndex + 1}`}
                    className="absolute inset-0 w-full h-full bg-black object-contain"
                  />
                )}

                {allMedia.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => goTo(activeIndex - 1)}
                      disabled={activeIndex === 0}
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                      aria-label="Previous image"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => goTo(activeIndex + 1)}
                      disabled={activeIndex === allMedia.length - 1}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                      aria-label="Next image"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}

                {allMedia.length > 1 && (
                  <div className="absolute bottom-2 right-2 bg-black/50 text-white text-xs font-medium px-2 py-0.5 rounded-full backdrop-blur-sm">
                    {activeIndex + 1} / {allMedia.length}
                  </div>
                )}
              </div>
            </div>

            {/* Thumbnails */}
            {allMedia.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
                {allMedia.map((media, i) => {
                  return (
                    <button
                      key={`${media.url}-${i}`}
                      type="button"
                      onClick={() => setActiveIndex(i)}
                      className={cn(
                        "relative flex-shrink-0 w-14 h-14 rounded-md overflow-hidden border-2 transition-all",
                        i === activeIndex
                          ? "border-brand-green ring-1 ring-brand-green/20"
                          : "border-transparent opacity-60 hover:opacity-100"
                      )}
                    >
                      {media.isVideo ? (
                        <VideoThumbnailThumb firstPhoto={firstPhotoUrl} />
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={media.url}
                          alt={`Thumbnail ${i + 1}`}
                          className="w-full h-full bg-black object-contain"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="aspect-video rounded-lg bg-muted flex items-center justify-center">
            <p className="text-sm text-muted-foreground">
              {/* An unclaimed row is a summary: its media is not sent yet. */}
              {item.foundation ? "No media" : "Media hidden until you claim"}
            </p>
          </div>
        )}

        <VideoLengthNote lengths={item.video_lengths} />
        <HeldVideoNote status={item.video_status} />

        {/* ── Title & Badges ───────────────────────── */}
        <div className="space-y-2">
          <h3 className="text-lg font-semibold font-display">
            {item.title || `Item ${item.id.slice(0, 8)}`}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{item.itemType}</Badge>
            <Badge variant="secondary">{item.areaLabel}</Badge>
            {plainCategoryName({ ...item, contentType: item.contentType ?? "listing" }) && (
              <Badge variant="secondary">
                {plainCategoryName({ ...item, contentType: item.contentType ?? "listing" })}
              </Badge>
            )}
            {condition && <Badge variant="outline">{condition}</Badge>}
          </div>
        </div>

        {/* ── Price ────────────────────────────────── */}
        {item.price_mode === "free" || item.price_mode === "on_request" ? (
          <p className="text-2xl font-bold font-display text-brand-green">
            {item.price_mode === "free" ? "Free" : "Price on request"}
          </p>
        ) : (
          item.price_cents != null && (
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold font-display text-brand-green">
                {formatZARShort(item.price_cents)}
              </p>
              {item.price_negotiable && (
                <Badge className="bg-brand-green/10 text-brand-green text-xs">Negotiable</Badge>
              )}
            </div>
          )
        )}

        <Separator />

        {/* ── Description ──────────────────────────── */}
        {item.description && (
          <div className="space-y-1.5">
            <h4 className="text-sm font-semibold">Description</h4>
            <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">
              <LinkedText text={item.description} />
            </p>
          </div>
        )}

        {/* ── Location ─────────────────────────────── */}
        {locationParts.length > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <div className="rounded-full bg-brand-green/10 p-1.5">
              <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
            <span className="text-muted-foreground">{locationParts.join(", ")}</span>
          </div>
        )}

        {/* ── Everything entered, links as real links ── */}
        <Separator />
        <SubmittedDetails item={{ ...item, contentType: item.contentType ?? "listing" }} />

        {/* ── Account Info ─────────────────────────── */}
        <Separator />
        <div className="space-y-1.5">
          <h4 className="text-sm font-semibold flex items-center gap-1.5">
            <User className="h-3.5 w-3.5" />
            Account
          </h4>
          <div className="text-sm text-muted-foreground space-y-1">
            {item.owner_name && <p className="text-foreground">{item.owner_name}</p>}
            {item.buyer_verification_required && (
              <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Buyer verification required
              </p>
            )}
          </div>
          <SellerFacts item={item} />
        </div>

        {/* ── Submission Time ──────────────────────── */}
        <p className="text-xs text-muted-foreground">
          Submitted <LiveRelativeTime date={item.created_at} />
        </p>
      </div>
    </div>
  );
}
