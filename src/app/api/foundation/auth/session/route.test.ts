/** @vitest-environment node */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, authenticateCaller } = vi.hoisted(() => ({
  rpc: vi.fn(),
  authenticateCaller: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-route", () => ({
  createFoundationRouteContext: () => ({
    authenticate: async () => (await authenticateCaller()).api,
    authenticateCaller,
    respond: async (response: Response) => response,
  }),
}));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkRateLimit: async () => ({ limited: false }),
  checkLocalRateLimit: () => ({ limited: false }),
  getClientRateLimitIdentity: () => ({ key: "client" }),
}));
vi.mock("@/lib/security/security-events", () => ({
  recordSecurityEvent: vi.fn(),
  securityContext: () => ({}),
}));

import { GET } from "./route";

const ACCOUNT = "4f0c1a7e-0d43-4c8f-9a51-1f2b3c4d5e6f";
const caller = (authenticatorStepMissing: boolean) => ({
  api: { rpc },
  accountId: ACCOUNT,
  sessionId: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  authenticatorStepMissing,
});
const get = () => GET(new NextRequest("https://verifymzansi.com/api/foundation/auth/session"));

beforeEach(() => {
  rpc.mockReset();
  authenticateCaller.mockReset();
});

describe("GET /api/foundation/auth/session", () => {
  it("answers a session that owes the second sign-in step without asking the database", async () => {
    authenticateCaller.mockResolvedValue(caller(true));
    const res = await get();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({ code: "second_step_required", reason: "second_step_required" });
    expect(body.redirectUrl).toBe("/account/two-step?next=%2Fdashboard");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("gives the same answer when the database refuses the step", async () => {
    authenticateCaller.mockResolvedValue(caller(false));
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "second sign-in step required",
        details: "second_step_required",
      },
    });
    const res = await get();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "second_step_required" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
