// Not server-only: the staff moderation queue (and its local probes) read it.
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { createLogger } from "../utils/logger";

const log = createLogger("StaffSellerFacts");
const count = z.number().int().nonnegative();

const sellerFacts = z.strictObject({
  items: z
    .array(
      z.strictObject({
        post_id: z.uuid(),
        joined_at: z.iso.datetime({ offset: true }),
        id_check: z.enum(["accepted", "pending", "none"]),
        live_posts: count,
        rejections: count,
        open_reports: count,
        upheld_reports: count,
        restrictions: count,
        /** The poster's latest answer; null when they were never asked. */
        social_share: z.boolean().nullable(),
      })
    )
    .max(25),
});
export type StaffSellerFacts = Omit<z.infer<typeof sellerFacts>["items"][number], "post_id">;

/**
 * For the posts the reviewer has claimed: the seller's history and the post's
 * social sharing answer (api.get_frontend_staff_seller_facts). A hint for the
 * reviewer only, so a failed read leaves it out instead of failing the queue.
 */
export async function readStaffSellerFacts(
  api: FoundationAuthenticatedApi,
  postIds: string[]
): Promise<Map<string, StaffSellerFacts>> {
  const facts = new Map<string, StaffSellerFacts>();
  if (postIds.length === 0) return facts;
  try {
    const result = await api.rpc(
      "get_frontend_staff_seller_facts",
      { p_posts: postIds.slice(0, 25) },
      { get: false }
    );
    if (result.error) throw new Error(result.error.code ?? "read failed");
    for (const { post_id, ...item } of sellerFacts.parse(result.data).items)
      if (postIds.includes(post_id)) facts.set(post_id, item);
  } catch (error) {
    log.warn("Seller facts unavailable", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return facts;
}
