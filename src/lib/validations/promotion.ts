import { AREA_ACTIONS, keptMainAction, type MainAction } from "@/lib/business/main-action";
import { eventTimeToIso, eventTimeForInput } from "@/lib/forms/event-time";
import { z } from "zod";
import {
  mapPinSchema,
  platformMediaUrlArraySchema,
  platformMediaUrlSchema,
  postLocationFields,
  postMediaMetadataFields,
  priceSchema,
  externalUrlOrEmptySchema,
  hasSpoofingChars,
  NO_HIDDEN_CHARS_MESSAGE,
} from "./shared";
import { eventEntryFields, eventSocialLinksSchema } from "./event-fields";
import type { BusinessCategory } from "@/types/enums";

const BUSINESS_CATEGORY_VALUES = [
  "health_medical",
  "beauty_personal",
  "fitness_wellness",
  "cleaning_garden",
  "automotive_services",
  "transport_storage",
  "pets_animals",
  "community_personal",
  "fashion_accessories",
  "electronics_tech",
  "groceries_essentials",
  "health_beauty",
  "home_living",
  "food_dining",
  "trade_maintenance",
  "professional_services",
  "education_training",
  "events_entertainment",
  "automotive_transport",
  "tourism_hospitality",
  "general_other",
] as const satisfies readonly BusinessCategory[];

/**
 * Zod schema for standalone promotion / advertisement creation and editing.
 * Validates all fields required for a standalone ad that is NOT tied to a
 * listing, storefront, or business profile.
 * Optionally links to a Mzansi Business via business_id.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EVENT_LEAD_MS = 365 * DAY_MS;
const MAX_EVENT_SPAN_MS = 90 * DAY_MS;

export const promotionSchema = z
  .object({
    title: z
      .string()
      .trim()
      .refine((value) => !hasSpoofingChars(value), NO_HIDDEN_CHARS_MESSAGE)
      .min(5, "Title must be at least 5 characters")
      .max(120, "Title cannot exceed 120 characters"),
    description: z
      .string()
      .trim()
      .refine((value) => !hasSpoofingChars(value), NO_HIDDEN_CHARS_MESSAGE)
      .min(20, "Description must be at least 20 characters")
      .max(5000, "Description cannot exceed 5000 characters"),
    promotion_type: z.literal("event"),
    category: z.string().trim().min(1).max(100).optional(),
    category_key: z.enum(BUSINESS_CATEGORY_VALUES).optional(),
    price_zar: priceSchema.optional(),
    form_version: z.literal(2).optional(),
    negotiable: z.boolean().default(false),
    ...postLocationFields,
    contact_methods: z
      .array(z.enum(["call", "whatsapp", "form"]))
      .min(1, "At least one contact method is required"),
    images: platformMediaUrlArraySchema(
      10,
      "Images must be hosted on the VerifyMzansi platform",
      "Maximum 10 images"
    ),
    videos: platformMediaUrlArraySchema(
      3,
      "Videos must be hosted on the VerifyMzansi platform",
      "Maximum 3 videos"
    )
      .optional()
      .default([]),
    video_thumbnail: platformMediaUrlSchema(
      "Video thumbnail must be hosted on the VerifyMzansi platform"
    ).optional(),
    ...postMediaMetadataFields,
    trialDays: z
      .union([z.literal(7), z.literal(30)])
      .optional()
      .default(7),
    termsAccepted: z.boolean().optional().default(false),
    logo_url: platformMediaUrlSchema("Logo must be hosted on the VerifyMzansi platform").optional(),
    start_date: z.string().datetime().optional(),
    end_date: z.string().datetime().optional(),
    business_id: z.string().uuid().optional(),
    /** Structured event details (JSONB) — optional for enriched events */
    event_details: z
      .object({
        event_type: z.string().max(80).optional(),
        venue_name: z.string().max(200).optional(),
        venue_capacity: z.number().int().min(0).optional(),
        ticket_tiers: z
          .array(
            z.object({
              name: z.string().min(1).max(80),
              price_cents: z.number().int().min(0).nullable(),
            })
          )
          .max(10)
          .optional(),
        tickets_url: externalUrlOrEmptySchema("Enter a valid ticketing URL"),
        website: externalUrlOrEmptySchema("Enter a valid website URL"),
        /** The organiser's main button (see src/lib/business/main-action.ts). */
        action_order: z
          .array(z.enum(AREA_ACTIONS.events as [MainAction, ...MainAction[]]).nullable())
          .max(2)
          .optional(),
        primary_action: z.enum(AREA_ACTIONS.events as [MainAction, ...MainAction[]]).optional(),
        map_directions: mapPinSchema,
        social_links: eventSocialLinksSchema,
        age_restriction: z.string().max(20).optional(),
        /** Older posts only: no longer asked on the form. */
        dress_code: z.string().max(300).optional(),
        ...eventEntryFields,
        lineup: z.string().max(2000).optional(),
        parking_available: z.boolean().optional(),
        accessibility: z.array(z.string().max(80)).optional(),
        food_drinks_available: z.boolean().optional(),
        bring_your_own: z.string().max(500).optional(),
        /* SA event additions — must be whitelisted or zod strips them.
           recurring and group_discount_available: older posts only. */
        recurring: z.enum(["one_off", "weekly", "monthly", "annual"]).optional(),
        rain_policy: z
          .enum(["outdoor_rain_or_shine", "moved_indoors", "postponed", "refunded"])
          .optional(),
        early_bird_deadline: z.string().max(30).optional(),
        group_discount_available: z.boolean().optional(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.form_version !== 2) return;
    if (data.price_zar === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["price_zar"],
        message: "Choose free entry or enter a starting entry price.",
      });
    if (!data.start_date)
      ctx.addIssue({
        code: "custom",
        path: ["start_date"],
        message: "Enter the event start date and time.",
      });
    if (!data.event_details?.event_type)
      ctx.addIssue({
        code: "custom",
        path: ["event_details", "event_type"],
        message: "Choose an event category.",
      });
    if (
      data.price_zar !== 0 &&
      data.event_details?.refund_policy === "full_until_days" &&
      !data.event_details.refund_days
    )
      ctx.addIssue({
        code: "custom",
        path: ["event_details", "refund_days"],
        message: "Enter how many days before the event a full refund is possible.",
      });
    if (data.start_date && data.end_date && new Date(data.end_date) <= new Date(data.start_date))
      ctx.addIssue({
        code: "custom",
        path: ["end_date"],
        message: "The end must be after the start.",
      });
  })
  .refine((data) => data.images.length > 0 || data.videos.length > 0, {
    message: "Add at least 1 photo or video",
    path: ["images"],
  })
  .refine(
    (data) => {
      if (data.start_date && data.end_date) {
        return new Date(data.end_date) >= new Date(data.start_date);
      }
      return true;
    },
    { message: "End date must be on or after start date", path: ["end_date"] }
  )
  // Events are free posts that stay visible until they end, so bound how far
  // ahead and how long they can run (mirrors promotions_event_window).
  .refine(
    (data) =>
      [data.start_date, data.end_date].every(
        (value) => !value || new Date(value).getTime() <= Date.now() + MAX_EVENT_LEAD_MS
      ),
    { message: "Events can be posted up to 12 months ahead.", path: ["start_date"] }
  )
  .refine(
    (data) =>
      !data.start_date ||
      !data.end_date ||
      new Date(data.end_date).getTime() - new Date(data.start_date).getTime() <= MAX_EVENT_SPAN_MS,
    { message: "An event can run for at most 90 days.", path: ["end_date"] }
  )
  .transform((data) => {
    const details = data.event_details ? { ...data.event_details } : undefined;
    if (details) {
      // Keep only answers that belong to the choices made.
      if (details.refund_policy !== "full_until_days") delete details.refund_days;
      if (details.ticket_sales !== "door" && details.ticket_sales !== "both")
        delete details.gate_payment;
      // The main button is kept only when the event can use it.
      if (
        !keptMainAction("events", details.primary_action, {
          contactMethods: data.contact_methods,
          website: details.website,
          ticketsUrl: details.tickets_url,
        })
      )
        delete details.primary_action;
    }
    if (data.form_version !== 2) return { ...data, event_details: details };
    const endDate =
      data.end_date ??
      (data.start_date
        ? eventTimeToIso(eventTimeForInput(data.start_date).slice(0, 10), true)
        : undefined);
    if (data.price_zar === 0 && details) {
      delete details.ticket_tiers;
      delete details.tickets_url;
      if (details.primary_action === "tickets") delete details.primary_action;
      if (details.action_order)
        details.action_order = details.action_order.map((choice) =>
          choice === "tickets" ? null : choice
        );
      delete details.early_bird_deadline;
      delete details.group_discount_available;
      delete details.refund_policy;
      delete details.refund_days;
      delete details.ticket_sales;
      delete details.gate_payment;
    }
    return { ...data, end_date: endDate, negotiable: false, event_details: details };
  });

/** Inferred input type for {@link promotionSchema}. */
type _PromotionInput = z.infer<typeof promotionSchema>;
