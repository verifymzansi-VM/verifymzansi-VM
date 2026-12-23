import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { GET } from "./route";

const ID = "22222222-2222-4222-8222-222222222222";
const caller = vi.hoisted(() => ({
  authenticatorAt: null as number | null,
  signedIn: true,
  rpc: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-route", () => ({
  createFoundationRouteContext: () => ({
    authenticateCaller: async () => {
      if (!caller.signedIn) throw new FoundationSessionError(401);
      return {
        api: { rpc: caller.rpc },
        accountId: ID,
        user: { id: ID },
        authenticatorAt: caller.authenticatorAt,
      };
    },
    respond: async (response: Response) => response,
  }),
}));

const account = (staff: unknown) => ({
  data: {
    version: 1,
    account_id: ID,
    email: "staff@example.invalid",
    phone: null,
    profile: PROFILE,
    totp_enrolled: true,
    staff,
  },
  error: null,
});
const PROFILE = {
  display_name: "Staff",
  public_name: null,
  bio: null,
  avatar_object_id: null,
  legal_first_name: null,
  legal_last_name: null,
  legal_name_locked: false,
  identity_verified: false,
  revision: 1,
  updated_at: "2026-12-01T00:00:00Z",
};
const staff = (can_access = true) => ({
  role: "governor",
  can_access,
  assigned_capabilities: ["queue:view"],
});
const minutesAgo = (minutes: number) => Math.floor(Date.now() / 1000 - minutes * 60);

async function ask() {
  const response = await GET(new NextRequest("https://verifymzansi.com/api/admin/refresh-check"));
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  caller.signedIn = true;
  caller.authenticatorAt = minutesAgo(1);
  caller.rpc.mockReset().mockResolvedValue(account(staff()));
});

describe("GET /api/admin/refresh-check", () => {
  it("says a code from the last 15 minutes is recent, and nothing else", async () => {
    expect(await ask()).toEqual({
      status: 200,
      body: { role: "governance_controller", recentCode: true },
    });
    // It reads the caller's own account and no staff records.
    expect(caller.rpc.mock.calls.map(([name]) => name)).toEqual(["get_my_account_context"]);
  });

  it("stops saying so a minute early, so the refresh that follows still fits", async () => {
    caller.authenticatorAt = minutesAgo(13.8);
    expect((await ask()).body.recentCode).toBe(true);
    caller.authenticatorAt = minutesAgo(14.2);
    expect((await ask()).body.recentCode).toBe(false);
    caller.authenticatorAt = minutesAgo(20);
    expect((await ask()).body.recentCode).toBe(false);
  });

  it.each([
    ["no code in this session", null, true],
    ["a code about to be 12 hours old", 12 * 60 - 0.5, true],
    ["a session the database refuses", 1, false],
  ])("asks for a code: %s", async (_name, age, canAccess) => {
    caller.authenticatorAt = age === null ? null : minutesAgo(age);
    caller.rpc.mockResolvedValue(account(staff(canAccess)));
    const { status, body } = await ask();
    expect(status).toBe(403);
    expect(body.code).toBe("step_up_required");
  });

  it("refuses a member who is not, or no longer, staff", async () => {
    caller.rpc.mockResolvedValue(account(null));
    const { status, body } = await ask();
    expect(status).toBe(403);
    expect(body.code).toBeUndefined();
    caller.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "x" } });
    expect((await ask()).status).toBe(403);
  });

  it("refuses a visitor who is not signed in", async () => {
    caller.signedIn = false;
    expect((await ask()).status).toBe(401);
    expect(caller.rpc).not.toHaveBeenCalled();
  });

  it("does not call a failed read a refusal", async () => {
    caller.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "x" } });
    expect((await ask()).status).toBe(503);
  });
});
