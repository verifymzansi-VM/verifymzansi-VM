import { z } from "zod";
import type { FoundationPublicApi } from "./public-api";
import { buildFoundationPostSearch, parseFoundationPostSearch } from "./post-search";
import { foundationBusinessTypeSchema } from "./business-type";
import { foundationEventWindowSchema } from "./event-window-dto";
import { frontendPostPresentationSchema } from "./post-presentation";
import { publicPostCoreSchema, validPublicPostCore } from "./public-post-contract";
export { foundationMediaUrl, foundationVideoUrl } from "./public-media-url";
const key = z
  .string()
  .regex(/^media\/[a-f0-9-]{36}$/)
  .nullable();
/** A video's own key, or its converted file once it exists (src/lib/media/video-copies.ts). */
const videoKey = z
  .string()
  .regex(/^media\/[a-f0-9-]{36}(?:\.hd\.mp4)?$/)
  .nullable();
/** Whether the video's light copy exists (update 20261201090000; absent before it). */
const video_light = z.boolean().optional();
const extra = z.object({
  items: z
    .array(
      z.looseObject({
        id: z.uuid(),
        preview: z.strictObject({ image_key: key, video_key: videoKey, video_light }),
      })
    )
    .max(48),
});
/** The card read itself failed (not a refused reply), so repeating it would
 * only wait on the database again. */
export class FoundationPostsUnavailableError extends Error {
  override name = "FoundationPostsUnavailableError";
  constructor() {
    super("Posts could not be loaded");
  }
}
/** The database refused the search request itself (SQLSTATE 22023: a filter
 * it does not accept), so repeating it cannot help; callers that only know
 * the parent class treat it as before. */
export class FoundationSearchRejectedError extends FoundationPostsUnavailableError {
  override name = "FoundationSearchRejectedError";
}
function searchFailure(error: { code?: string }) {
  return error.code === "22023"
    ? new FoundationSearchRejectedError()
    : new FoundationPostsUnavailableError();
}
/** Public cards with their preview pictures, without presentations. */
export async function searchFoundationCards(api: FoundationPublicApi, input: unknown) {
  const { data, error } = await api.rpc("search_post_cards", buildFoundationPostSearch(input));
  if (error) throw searchFailure(error);
  return parseCards(data);
}
function parseCards(data: unknown) {
  const enriched = extra.parse(data);
  const plain = parseFoundationPostSearch({
    ...(data as object),
    items: enriched.items.map(({ preview: _preview, ...item }) => item),
  });
  return {
    ...plain,
    items: plain.items.map((item) => ({
      ...item,
      preview: enriched.items.find((row) => row.id === item.id)!.preview,
    })),
  };
}

const presentation = z.strictObject({
  business_type: foundationBusinessTypeSchema.nullable(),
  event_window: foundationEventWindowSchema.nullable(),
  frontend: frontendPostPresentationSchema.optional(),
});
export type FoundationCardPresentation = z.infer<typeof presentation>;
const presented = z.object({
  presentation_contract: z.literal("restored-public-v1"),
  items: z.array(z.looseObject({ id: z.uuid(), presentation })).max(48),
});
/** Opt-in metadata leaves the deployed baseline response contract unchanged. */
export async function searchFoundationPresentedCards(api: FoundationPublicApi, input: unknown) {
  const request = buildFoundationPostSearch(input);
  const { data, error } = await api.rpc("search_post_cards", {
    p_request: { ...request.p_request, presentation: true, frontend_presentation: true },
  });
  if (error) throw searchFailure(error);
  const enriched = presented.parse(data);
  const { presentation_contract: _contract, ...body } = data as Record<string, unknown>;
  const plain = parseCards({
    ...body,
    items: enriched.items.map(({ presentation: _presentation, ...item }) => item),
  });
  if (
    plain.items.length > (request.p_request.limit ?? 24) ||
    plain.items.some((item, index) => {
      const fields = enriched.items[index]!.presentation;
      return (
        (item.kind === "event") !== (fields.event_window !== null) ||
        (item.kind !== "business" && fields.business_type !== null)
      );
    })
  )
    throw new Error("Invalid public card presentation");
  return {
    ...plain,
    items: plain.items.map((item, index) => ({
      ...item,
      presentation: enriched.items[index]!.presentation,
    })),
  };
}

const showroomCard = z
  .strictObject({
    ...publicPostCoreSchema.shape,
    summary: z.string().max(300),
    is_new: z.boolean(),
    preview: z.strictObject({ image_key: key, video_key: videoKey, video_light }),
  })
  .refine(validPublicPostCore);
const showroomPage = z
  .strictObject({ items: z.array(showroomCard).max(15) })
  .refine((page) => new Set(page.items.map((card) => card.id)).size === page.items.length);
export type FoundationShowroomCard = z.infer<typeof showroomCard>;
const presentedShowroomCard = z
  .strictObject({
    ...showroomCard.shape,
    presentation,
  })
  .refine(validPublicPostCore);
const presentedShowroomPage = z
  .strictObject({
    presentation_contract: z.literal("restored-public-v1"),
    items: z.array(presentedShowroomCard).max(15),
  })
  .refine(
    (page) =>
      new Set(page.items.map((card) => card.id)).size === page.items.length &&
      page.items.every(
        (item) =>
          (item.kind === "event") === (item.presentation.event_window !== null) &&
          (item.kind === "business" || item.presentation.business_type === null)
      )
  );
export type FoundationPresentedShowroomCard = z.infer<typeof presentedShowroomCard>;
export interface FoundationShowroomRequest {
  showroom: "home" | "business" | "market" | "tourism";
  province?: string;
  city?: string;
}
/** The fair showroom order for one visitor area (20261122023000_fair_showroom.sql):
 * at most 15 cards (home) or 7 (an area), in showroom order, each with is_new. */
export async function loadFoundationShowroom(
  api: FoundationPublicApi,
  request: FoundationShowroomRequest
): Promise<FoundationShowroomCard[]> {
  const { data, error } = await api.rpc("showroom_feed", { p_request: { ...request } });
  if (error) throw new Error("Showroom could not be loaded");
  return showroomPage.parse(data).items;
}
/** Fair showroom order with opt-in card presentations in a single RPC
 * (20261207071500_showroom_presentations_and_search_perf.sql). */
export async function loadFoundationPresentedShowroom(
  api: FoundationPublicApi,
  request: FoundationShowroomRequest
): Promise<FoundationPresentedShowroomCard[]> {
  const { data, error } = await api.rpc("showroom_feed", {
    p_request: { ...request, presentation: true, frontend_presentation: true },
  });
  if (error) throw new FoundationPostsUnavailableError();
  return presentedShowroomPage.parse(data).items;
}
