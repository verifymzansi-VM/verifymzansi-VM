import { keptMainAction } from "@/lib/business/main-action";
import { z } from "zod";
import { listingSchema } from "../validations/listing";
import { businessSchema } from "../validations/business-unified";
import { promotionSchema } from "../validations/promotion";
import { parseListingAttributes, parseAttributeMoney } from "../domains/taxonomy/attributes";
import { postContactSelectionSchema } from "../domains/posts/contact-channels";
import { storeListingPriceTerms } from "../domains/listings/price-terms";
import { finishListingAttributes } from "../domains/listings/market-extras";
import { resolveRestoredLocality } from "./restored-locality";
import reference from "../domains/taxonomy/reference.json";
import { isTrustedPlatformMediaUrl } from "../utils/media-url";
import { buildBusinessMutationPayload } from "@/lib/forms/business-mutation-payload";
import { getBusinessVenuePhotoUrls } from "../business/venue-photos";
import { businessNumber, normalizeSaPhone } from "../utils/phone";
import {
  SOCIAL_SHARE_WORDING,
  SOCIAL_SHARE_WORDING_VERSION,
  socialShareOffered,
} from "../social-share";

export const VERIFIED_NUMBER_ONLY_MESSAGE =
  "Verify your account phone before offering Call or WhatsApp.";
/** The page was opened before the account's verified number changed. */
export const VERIFIED_NUMBER_CHANGED_MESSAGE =
  "Your verified number changed. Refresh the page and try again.";

/**
 * Resolve the verified defaults from the account. Older clients send these
 * numbers directly. Only postContacts can set a separate number for a channel.
 */
function verifiedBusinessContacts(
  methods: readonly string[] | undefined,
  sent: { phone?: string | null; whatsapp?: string | null },
  verifiedPhone: string | null | undefined
) {
  const verified = verifiedPhone || null;
  for (const number of [sent.phone, sent.whatsapp])
    if (number && normalizeSaPhone(number) !== verified)
      throw new RestoredPostInputError(
        verified ? VERIFIED_NUMBER_CHANGED_MESSAGE : VERIFIED_NUMBER_ONLY_MESSAGE
      );
  const on = (method: "call" | "whatsapp", number: string | null | undefined) =>
    methods ? methods.includes(method) : Boolean(number);
  return {
    phone: verified && on("call", sent.phone) ? verified : null,
    whatsapp: verified && on("whatsapp", sent.whatsapp) ? verified : null,
  };
}

function postContacts(
  methods: readonly string[] | undefined,
  numbers: { phone?: string; whatsapp?: string } | undefined,
  defaults: { phone?: string | null; whatsapp?: string | null } = {}
) {
  const custom: string[] = [];
  const result = { ...defaults, custom };
  for (const channel of ["call", "whatsapp"] as const) {
    const key = channel === "call" ? "phone" : "whatsapp";
    const raw = numbers?.[key]?.trim();
    if (!raw || !methods?.includes(channel)) continue;
    const parsed = businessNumber(raw);
    if (!parsed || (channel === "whatsapp" && parsed.kind !== "mobile"))
      throw new RestoredPostInputError(
        channel === "call"
          ? "Enter a valid South African phone number."
          : "Enter a South African mobile number for WhatsApp."
      );
    result[key] = parsed.number;
    custom.push(channel);
  }
  return custom.length ? result : defaults;
}
const envelope = z.looseObject({
  postNumbers: z
    .strictObject({ phone: z.string().max(32).optional(), whatsapp: z.string().max(32).optional() })
    .optional(),
  publicPin: z.boolean().optional(),
  postRequestId: z.uuid().transform((value) => value.toLowerCase()),
  postingTerms: z.strictObject({
    version: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    document_hash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  expectedRevision: z.number().int().min(1).max(2147483646).optional(),
  /** The answer to "Share this post on our social media?" (create forms only). */
  socialShare: z
    .strictObject({
      granted: z.boolean(),
      // Only the wording the forms show today; an older page reloads.
      wording_version: z.literal(SOCIAL_SHARE_WORDING_VERSION),
    })
    .optional(),
});
export class RestoredPostInputError extends Error {
  override name = "RestoredPostInputError";
}
/** The path part of the public media address. Empty in production
 * (https://media.verifymzansi.com); the private browser-test copy serves media
 * under a path (/e2e-media), which upload addresses carry before /media/. */
function mediaBasePath() {
  try {
    return new URL(process.env.NEXT_PUBLIC_MEDIA_URL ?? "").pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}
export function restoredMediaKey(value: string) {
  if (!isTrustedPlatformMediaUrl(value))
    throw new RestoredPostInputError("Upload the media through this form before submitting");
  let path = new URL(value).pathname.replace(/^\/api\/media\/serve\//, "/");
  const base = mediaBasePath();
  if (base && path.startsWith(`${base}/`)) path = path.slice(base.length);
  const match = /^\/media\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(path);
  if (!match)
    throw new RestoredPostInputError("An older upload cannot be used. Upload the file again.");
  return `media/${match[1]!}`;
}
type MediaItem = {
  object_key: string;
  purpose: "cover" | "gallery" | "video";
  position: number;
  focal_x?: number;
  focal_y?: number;
};
type PresentationMedia = {
  object_key: string;
  purpose: "logo" | "poster" | "venue";
  position: number;
};
function media(
  images: string[],
  videos: string[],
  logo: string | null | undefined,
  poster: string | null | undefined,
  focalX?: number,
  focalY?: number,
  venue: string[] = []
) {
  const photos = [...new Set(images.filter(Boolean))];
  const items: MediaItem[] = photos.map((url, index) => ({
    object_key: restoredMediaKey(url),
    purpose: index === 0 ? "cover" : "gallery",
    position: index === 0 ? 0 : index - 1,
    ...(index === 0 ? { focal_x: focalX ?? 0.5, focal_y: focalY ?? 0.5 } : {}),
  }));
  items.push(
    ...[...new Set(videos.filter(Boolean))].map((url, index) => ({
      object_key: restoredMediaKey(url),
      purpose: "video" as const,
      position: index,
      ...(index === 0 ? { focal_x: focalX ?? 0.5, focal_y: focalY ?? 0.5 } : {}),
    }))
  );
  const extra: PresentationMedia[] = [];
  if (logo) extra.push({ object_key: restoredMediaKey(logo), purpose: "logo", position: 0 });
  if (poster) extra.push({ object_key: restoredMediaKey(poster), purpose: "poster", position: 0 });
  extra.push(
    ...[...new Set(venue)].map((url, index) => ({
      object_key: restoredMediaKey(url),
      purpose: "venue" as const,
      position: index,
    }))
  );
  return { media: items, presentation_media: extra };
}
function activity(category: string, input: string | undefined, required = false) {
  if (!input) {
    if (required) throw new RestoredPostInputError("Choose the activity for this post");
    return null;
  }
  const normalized = input
    .trim()
    .toLowerCase()
    .replace(/[\s&/-]+/g, "_");
  const row = reference.activities.find(
    (a) =>
      a.category === category &&
      (a.key === input || a.label.toLowerCase() === input.toLowerCase() || a.key === normalized)
  );
  if (!row) throw new RestoredPostInputError("Choose a valid activity for this category");
  return row.key;
}
/** The seller's explicit price choice. Without one (older callers) an amount
 * is kept and zero reads as Free, or as "Salary not provided" for a job. */
function restoredListingPrice(
  category: string,
  priceZar: number,
  mode: "amount" | "free" | "on_request" | undefined
) {
  if (mode === "free" || mode === "on_request") return { mode };
  if (priceZar > 0)
    return { mode: "amount" as const, amount_cents: parseAttributeMoney(String(priceZar)) };
  if (mode === "amount") throw new RestoredPostInputError("Enter a valid price");
  return { mode: category === "jobs_services" ? ("on_request" as const) : ("free" as const) };
}
/** This normalized command is accepted only through a server-attested stage.
 * The database still derives ownership, funding, publication and verification.
 * All fields are existing form assertions; none can confer a role or badge.
 *
 * A new post from a create form carries the poster's answer to the social
 * media sharing question (social_share) whenever its posting terms offer
 * sharing; the database records it with the post. An edit never carries one
 * (a saved post's answer changes in the dashboard), nor does a spreadsheet
 * row (`imported`): its drafts are answered later. */
export function buildRestoredPostInput(
  collection: "listings" | "businesses" | "promotions",
  input: unknown,
  fallbackLocality?: { province: string; city: string },
  editing = false,
  /** Account phone used when no separate number was chosen. */
  verifiedPhone?: string | null,
  { imported = false }: { imported?: boolean } = {}
) {
  const payload = buildPostPayload(collection, input, fallbackLocality, editing, verifiedPhone);
  // Separate contact details never stand in for account verification.
  if ("custom" in payload.contacts && !verifiedPhone)
    throw new RestoredPostInputError(VERIFIED_NUMBER_ONLY_MESSAGE);
  const { socialShare } = envelope.parse(input);
  if (editing || imported) {
    if (socialShare)
      throw new RestoredPostInputError(
        "Choose social media sharing for a saved post in your dashboard"
      );
    return payload;
  }
  if (!socialShareOffered(payload.terms.version)) {
    if (socialShare)
      throw new RestoredPostInputError("Reload the page to see the current posting terms");
    return payload;
  }
  if (!socialShare) throw new RestoredPostInputError(SOCIAL_SHARE_WORDING.error);
  return { ...payload, social_share: socialShare };
}

function buildPostPayload(
  collection: "listings" | "businesses" | "promotions",
  input: unknown,
  fallbackLocality: { province: string; city: string } | undefined,
  editing: boolean,
  verifiedPhone: string | null | undefined
) {
  const transport = envelope.parse(input);
  if (editing && transport.expectedRevision === undefined)
    throw new RestoredPostInputError("Reload your post before saving changes");
  if (collection === "listings") {
    const data = listingSchema.parse(input);
    if (!editing && !data.termsAccepted)
      throw new RestoredPostInputError("Accept the posting terms before submitting");
    const pair = resolveRestoredLocality(data.province, data.city);
    // Pets choice mirrored to pets_allowed, answers to hidden questions dropped.
    const sourceAttrs: Record<string, unknown> = finishListingAttributes(
      data.category,
      data.attributes as Parameters<typeof finishListingAttributes>[1]
    );
    const canonical: Record<string, unknown> = {};
    for (const field of reference.listingFields.filter((f) => f.category === data.category)) {
      const value = field.key === "condition" ? data.condition : sourceAttrs[field.sourceKey];
      if (value === undefined || value === "") continue;
      canonical[field.key] =
        field.unit === "ZAR_cents" ? parseAttributeMoney(String(value)) : value;
    }
    const attributes = parseListingAttributes(data.category, canonical);
    const price = restoredListingPrice(data.category, data.price_zar, data.price_mode);
    const terms = { price, negotiable: data.negotiable };
    storeListingPriceTerms(terms, data.category);
    return {
      request_id: transport.postRequestId,
      expected_revision: transport.expectedRevision,
      context: {
        kind: "listing" as const,
        area: "market" as const,
        category: data.category,
        activity: null,
      },
      contacts: postContacts(data.contactMethods, transport.postNumbers),
      detail: { contact_channels: postContactSelectionSchema.parse(data.contactMethods) },
      content: {
        title: data.title,
        description: data.description,
        province_id: pair.p_province,
        city_id: pair.p_city,
      },
      listing_terms: terms,
      attributes,
      trial_days: data.trialDays,
      terms: transport.postingTerms,
      terms_accepted: !editing && data.termsAccepted,
      ...media(
        data.images,
        data.videos,
        data.logo_url,
        data.videoThumbnail,
        data.focal_x,
        data.focal_y
      ),
      presentation: {
        ...(data.action_order?.some(Boolean) ? { action_order: data.action_order } : {}),
        ...(data.map_directions ? { map_directions: data.map_directions } : {}),
        location_town: data.town || null,
        location_address: data.address || null,
        source_attributes: sourceAttrs,
        // The seller's links, shown as tappable buttons (public allow-list keys).
        ...(data.website ? { website: data.website } : {}),
        // The seller's main button, kept only when the listing can use it.
        ...(keptMainAction("market", data.primaryAction, {
          contactMethods: data.contactMethods,
          website: data.website,
        })
          ? { primary_action: data.primaryAction }
          : {}),
        ...(data.social_links && Object.values(data.social_links).some(Boolean)
          ? {
              social_links: Object.fromEntries(
                Object.entries(data.social_links).filter(([, url]) => Boolean(url))
              ),
            }
          : {}),
        layout_width: data.videos.length ? (data.media_width ?? null) : null,
        layout_height: data.videos.length ? (data.media_height ?? null) : null,
      },
    };
  }
  if (collection === "businesses") {
    const data = businessSchema.parse(input);
    if (!editing && !data.termsAccepted)
      throw new RestoredPostInputError("Accept the posting terms before submitting");
    const normalized = buildBusinessMutationPayload(data);
    const row = reference.categories.find((c) => c.key === data.category && c.kind === "business");
    if (!row) throw new RestoredPostInputError("Choose a supported business category");
    const pair = resolveRestoredLocality(
      data.location_province || fallbackLocality?.province || "",
      data.location_city || fallbackLocality?.city || ""
    );
    const {
      phone,
      whatsapp,
      logo_url,
      cover_photo,
      cover_video,
      video_thumbnail,
      gallery_photos,
      ...presentation
    } = normalized;
    // Business numbers remain private until the existing contact-reveal boundary.
    return {
      request_id: transport.postRequestId,
      expected_revision: transport.expectedRevision,
      context: {
        kind: "business" as const,
        area: row.area,
        category: row.key,
        activity: activity(row.key, data.subcategory, row.activityRequired),
      },
      detail: {},
      content: {
        title: data.business_name,
        description: data.description,
        province_id: pair.p_province,
        city_id: pair.p_city,
      },
      business_type: normalized.business_type,
      trial_days: data.trialDays,
      terms: transport.postingTerms,
      terms_accepted: !editing && data.termsAccepted,
      contacts: postContacts(
        data.contact_methods,
        transport.postNumbers,
        verifiedBusinessContacts(
          data.contact_methods,
          {
            phone: transport.postNumbers?.phone?.trim() ? null : phone,
            whatsapp: transport.postNumbers?.whatsapp?.trim() ? null : whatsapp,
          },
          verifiedPhone
        )
      ),
      ...media(
        [cover_photo, ...gallery_photos].filter((v): v is string => !!v),
        cover_video ? [cover_video] : [],
        logo_url,
        video_thumbnail,
        data.focal_x,
        data.focal_y,
        getBusinessVenuePhotoUrls(data.business_details, data.category_details)
      ),
      presentation:
        transport.publicPin && data.map_directions
          ? { ...presentation, map_directions: data.map_directions, public_pin: true }
          : presentation,
    };
  }
  const data = promotionSchema.parse(input);
  if (!editing && !data.termsAccepted)
    throw new RestoredPostInputError("Accept the posting terms before submitting");
  if (
    !data.start_date ||
    !data.end_date ||
    Date.parse(data.end_date) <= Date.parse(data.start_date)
  )
    throw new RestoredPostInputError("Choose an event end time after its start time");
  const pair = resolveRestoredLocality(data.province, data.city);
  return {
    request_id: transport.postRequestId,
    expected_revision: transport.expectedRevision,
    context: {
      kind: "event" as const,
      area: "tourism_events" as const,
      category: "events",
      activity: activity("events", data.event_details?.event_type, true),
    },
    contacts: postContacts(data.contact_methods, transport.postNumbers),
    detail: {
      contact_channels: postContactSelectionSchema.parse(data.contact_methods),
      starts_at: data.start_date,
      ends_at: data.end_date,
      timezone: "Africa/Johannesburg",
    },
    content: {
      title: data.title,
      description: data.description,
      province_id: pair.p_province,
      city_id: pair.p_city,
    },
    trial_days: null,
    terms: transport.postingTerms,
    terms_accepted: !editing && data.termsAccepted,
    ...media(
      data.images,
      data.videos,
      data.logo_url,
      data.video_thumbnail,
      data.focal_x,
      data.focal_y
    ),
    presentation: {
      location_town: data.location_town || null,
      location_address: data.location_address || null,
      event_details: data.event_details ?? {},
      category_label: data.category ?? null,
      category_key: data.category_key ?? null,
      business_id: data.business_id ?? null,
      ticket_price_cents:
        data.price_zar === undefined ? null : parseAttributeMoney(String(data.price_zar)),
      layout_width: data.videos.length ? (data.media_width ?? null) : null,
      layout_height: data.videos.length ? (data.media_height ?? null) : null,
    },
  };
}
