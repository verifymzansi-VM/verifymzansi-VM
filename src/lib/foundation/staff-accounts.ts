import "server-only";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { hasDatabaseReason } from "./error-reasons";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";

/**
 * Accounts search (20261130230100_staff_tools_and_closure_credit.sql): one
 * account by its exact email address or account number, never a partial
 * match (owner decision O5). The database checks account:restore (governors
 * and admins) and records every search, found or not, for the audit log. The
 * answer never carries the email.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What staff type: an exact email address or an account number. */
export const staffAccountQuery = z.strictObject({
  query: z
    .string()
    .trim()
    .min(3)
    .max(254)
    .refine((value) => UUID.test(value) || /^[^\s@]+@[^\s@]+$/.test(value), {
      message: "Type an exact email address or account number.",
    }),
});

const instant = z.iso.datetime({ offset: true });
const account = z.strictObject({
  id: z.uuid(),
  name: z.string().max(120).nullable(),
  joined_at: instant,
  closed_at: instant.nullable(),
  erase_after: instant.nullable(),
  erased_at: instant.nullable(),
  id_check: z.enum(["accepted", "pending", "none"]),
  restrictions: z.number().int().nonnegative(),
});
const answer = z.strictObject({ account: account.nullable() });

export type StaffAccount = {
  id: string;
  name: string | null;
  joinedAt: string;
  closedAt: string | null;
  eraseAfter: string | null;
  erasedAt: string | null;
  idCheck: "accepted" | "pending" | "none";
  restrictions: number;
};

export async function findStaffAccount(
  api: FoundationAuthenticatedApi,
  query: string
): Promise<StaffAccount | null> {
  const result = await api.rpc("find_staff_account", { p_query: query }, { get: false });
  if (result.error && hasDatabaseReason(result.error, "account_query_invalid"))
    throw new FoundationStaffCommandError(422, "Type an exact email address or account number.");
  const found = (await settleStaffCommand(Promise.resolve(result), answer)).account;
  return found
    ? {
        id: found.id,
        name: found.name,
        joinedAt: found.joined_at,
        closedAt: found.closed_at,
        eraseAfter: found.erase_after,
        erasedAt: found.erased_at,
        idCheck: found.id_check,
        restrictions: found.restrictions,
      }
    : null;
}
