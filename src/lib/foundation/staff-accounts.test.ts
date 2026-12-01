/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { findStaffAccount, staffAccountQuery } from "./staff-accounts";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

const id = "11111111-1111-4111-8111-111111111111";
const apiAnswering = (data: unknown, error: unknown = null) =>
  ({ rpc: vi.fn(async () => ({ data, error })) }) as unknown as FoundationAuthenticatedApi;

describe("staff account search", () => {
  it("accepts an exact email or account number only", () => {
    expect(staffAccountQuery.parse({ query: " person@example.invalid " }).query).toBe(
      "person@example.invalid"
    );
    expect(staffAccountQuery.parse({ query: id }).query).toBe(id);
    for (const query of ["Thando", "ab", "person@", "@example.invalid"])
      expect(staffAccountQuery.safeParse({ query }).success).toBe(false);
  });

  it("gives the account's short name, joined date, state, ID check and restrictions", async () => {
    const api = apiAnswering({
      account: {
        id,
        name: "Thando D.",
        joined_at: "2026-11-01T08:00:00+00:00",
        closed_at: null,
        erase_after: null,
        erased_at: null,
        id_check: "accepted",
        restrictions: 1,
      },
    });
    expect(await findStaffAccount(api, "person@example.invalid")).toEqual({
      id,
      name: "Thando D.",
      joinedAt: "2026-11-01T08:00:00+00:00",
      closedAt: null,
      eraseAfter: null,
      erasedAt: null,
      idCheck: "accepted",
      restrictions: 1,
    });
    expect(api.rpc).toHaveBeenCalledWith(
      "find_staff_account",
      { p_query: "person@example.invalid" },
      { get: false }
    );
  });

  it("answers null when no account matches, and refuses an answer carrying more", async () => {
    expect(await findStaffAccount(apiAnswering({ account: null }), id)).toBeNull();
    await expect(
      findStaffAccount(
        apiAnswering({ account: null, email: "person@example.invalid" }),
        "person@example.invalid"
      )
    ).rejects.toThrow();
  });

  it("words a refused query and a refused staff member", async () => {
    await expect(
      findStaffAccount(
        apiAnswering(null, { code: "22023", details: "account_query_invalid" }),
        "x@y"
      )
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      findStaffAccount(apiAnswering(null, { code: "42501", message: "capability not granted" }), id)
    ).rejects.toMatchObject({ status: 403 });
  });
});
