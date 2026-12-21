import { z } from "zod";
import { foundationMediaUrl } from "./public-media-url";
// Only explicit owner assertions are presented. This projection contains no
// private contact numbers, owner identity, verification or funding authority.
const presentationFields = z.strictObject({
  // Sent only by a database without update 20261127055550 (or one rolled back
  // to before it) and dropped below: business numbers reach a page only through
  // the click-to-view route.
  business_contacts: z.unknown().optional(),
  data: z
    .record(z.string(), z.unknown())
    .refine(
      (value) =>
        ![
          "owner_id",
          "user_id",
          "account_id",
          "role",
          "capabilities",
          "verified",
          "identity_verified",
          "phone",
          "whatsapp",
          "status",
          "entitlement_id",
        ].some((key) => key in value)
    ),
  media: z
    .array(
      z.strictObject({
        purpose: z.enum(["logo", "poster", "venue"]),
        position: z.number().int().min(0).max(9),
        object_key: z.string().regex(/^media\/[a-f0-9-]{36}$/),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
    )
    .max(12),
});
export const frontendPostPresentationSchema = presentationFields.transform(
  ({ business_contacts: _dropped, ...presentation }) => presentation
);
export type FrontendPostPresentation = z.infer<typeof frontendPostPresentationSchema>;
/** Bounded owner layout hints for video; never replace inspected image facts. */
export function presentedVideoLayout(frontend: FrontendPostPresentation | undefined) {
  const width = frontend?.data.layout_width ?? frontend?.data.media_width,
    height = frontend?.data.layout_height ?? frontend?.data.media_height;
  return typeof width === "number" &&
    typeof height === "number" &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 20000 &&
    height <= 20000
    ? { width, height }
    : null;
}
export function presentedFormFields(frontend: FrontendPostPresentation | undefined) {
  if (!frontend) return {};
  const data = frontend.data;
  // Explicit mapping prevents a presentation record replacing canonical id,
  // title, status, pricing, contact gates or verification facts.
  const allowed = [
    "slug",
    "location_town",
    "location_address",
    "store_number",
    "map_directions",
    "website",
    "social_links",
    "primary_action",
    "action_order",
    "services_offered",
    "service_areas",
    "business_details",
    "category_details",
    "operating_hours",
    "payment_methods_accepted",
    "delivery_options",
    "layout_template",
    "event_details",
    "business_id",
    "category_key",
  ];
  const fields = Object.fromEntries(
    allowed.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]])
  );
  const logo = frontend.media.find((m) => m.purpose === "logo"),
    poster = frontend.media.find((m) => m.purpose === "poster");
  if (logo) fields.logo_url = foundationMediaUrl(logo.object_key);
  if (poster) fields.video_thumbnail = foundationMediaUrl(poster.object_key);
  if (
    data.source_attributes &&
    typeof data.source_attributes === "object" &&
    !Array.isArray(data.source_attributes)
  )
    fields.attributes = data.source_attributes;
  return fields;
}

// Which channels the click-to-view route can serve for a business
// (data.business_contact_options, internal.frontend_post_presentation): the
// business's ticked contact methods with a number the route accepts. Never
// the numbers.
const businessContactOptionsSchema = z.strictObject({
  call: z.boolean(),
  whatsapp: z.boolean(),
});

/** Which business numbers a visitor can ask for with "Show number". Without
 * the database's answer (a reply from before update 20261127055550) none. */
export function businessContactAvailability(frontend: FrontendPostPresentation | undefined) {
  const options = businessContactOptionsSchema.safeParse(frontend?.data.business_contact_options);
  return {
    phone: options.success && options.data.call,
    whatsapp: options.success && options.data.whatsapp,
    email: false,
  };
}
