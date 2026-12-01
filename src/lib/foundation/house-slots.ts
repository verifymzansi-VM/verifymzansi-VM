import "server-only";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { settleStaffCommand } from "./staff-command";

/**
 * House slots, read only (api.get_staff_house_slots,
 * 20261130230100_staff_tools_and_closure_credit.sql): who holds running
 * house slots, how many and until when. Admins only (free_credit:view).
 * Granting and ending stay the owner's step (internal.grant_house_slots).
 */
const answer = z.strictObject({
  items: z
    .array(
      z.strictObject({
        holder: z.string().min(1).max(120),
        slots: z.number().int().positive(),
        ends_at: z.iso.datetime({ offset: true }),
      })
    )
    .max(500),
});

export type HouseSlotHolder = { holder: string; slots: number; endsAt: string };

export async function readHouseSlots(api: FoundationAuthenticatedApi): Promise<HouseSlotHolder[]> {
  const { items } = await settleStaffCommand(
    api.rpc("get_staff_house_slots", {}, { get: false }),
    answer
  );
  return items.map((item) => ({ holder: item.holder, slots: item.slots, endsAt: item.ends_at }));
}
