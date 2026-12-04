/** @vitest-environment node */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/owner-route", async () => {
  const { enterFoundationPartnerCode } = await import("@/lib/foundation/partners");
  return {
    // The signed-in caller and body read are the shared route's; here only
    // the command and its refusal mapping are exercised.
    handleFoundationOwnerRoute: async (options: {
      request: NextRequest;
      command: (api: unknown, body: unknown) => Promise<unknown>;
      refusal: (error: unknown) => { status: number; error: string; reason: string } | null;
    }) => {
      try {
        const data = await options.command({ rpc }, await options.request.json());
        return Response.json(data);
      } catch (error) {
        const refused = options.refusal(error);
        if (!refused) throw error;
        return Response.json(refused, { status: refused.status });
      }
    },
    enterFoundationPartnerCode,
  };
});

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new NextRequest("https://verifymzansi.com/api/foundation/partner/code", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );

beforeEach(() => rpc.mockReset());

describe("POST /api/foundation/partner/code", () => {
  it("links the caller to the partner and returns the code", async () => {
    rpc.mockResolvedValue({ data: { partner_code: "THANDO1", linked: true }, error: null });
    const res = await post({ code: "thando1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ partner_code: "THANDO1", linked: true });
    expect(rpc).toHaveBeenCalledWith("enter_partner_code", { p_code: "thando1" });
  });

  it.each([
    ["partner_code_unknown", "PT404", 404],
    ["partner_code_closed", "PT409", 409],
    ["partner_code_own", "PT409", 409],
  ])("refuses %s in words", async (detail, code, status) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "refused", details: detail } });
    const res = await post({ code: "THANDO1" });
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body.reason).toBe(detail);
    expect(body.error).toMatch(/[a-z] [a-z]/);
  });

  it("refuses a malformed code before the database", async () => {
    const res = await post({ code: "no!" });
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
