/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { addressLimitAction, isMemberAction } from "./member-limits";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  local: vi.fn(),
  accountId: "00000000-0000-4000-8000-000000000001",
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/utils/rate-limit", async (original) => ({
  ...((await original()) as object),
  checkRateLimit: mocks.check,
  checkLocalRateLimit: mocks.local,
  getClientRateLimitIdentity: () => ({ key: "shared-address" }),
}));
vi.mock("./runtime-connection", () => ({ readFoundationRuntimeConnection: () => ({}) }));
vi.mock("./request-route", () => ({
  createFoundationRouteContext: () => ({
    authenticate: async () => ({}),
    authenticateCaller: async () => ({ api: {}, accountId: mocks.accountId }),
    respond: async (response: Response) => response,
  }),
}));

import { createLogger } from "../utils/logger";
import { handleFoundationOwnerRoute } from "./owner-route";

const register = JSON.parse(readFileSync("docs/testing/limits-register.json", "utf8")) as {
  limits: { action?: string; tiers?: { limit: number; ttl: number }[] }[];
};
const tiers = (action: string) => register.limits.find((entry) => entry.action === action)?.tiers;
const memberActions = register.limits
  .map((entry) => entry.action)
  .filter((action): action is string => !!action && isMemberAction(action));

describe("member limits", () => {
  it.each(memberActions)("%s has an address ceiling at least five times wider", (action) => {
    const own = tiers(action)!;
    const address = tiers(addressLimitAction(action))!;
    expect(address.map((tier) => tier.ttl)).toEqual(own.map((tier) => tier.ttl));
    own.forEach((tier, index) =>
      expect(address[index].limit).toBeGreaterThanOrEqual(tier.limit * 5)
    );
  });

  it("covers the member actions and leaves the others alone", () => {
    expect(memberActions.length).toBeGreaterThan(30);
    expect(addressLimitAction("listing_create")).toBe("listing_create:address");
    expect(addressLimitAction("auth:login")).toBe("auth:login");
    expect(isMemberAction("admin:queue")).toBe(false);
  });
});

describe("owner routes count the member, not the network", () => {
  const run = (action: string, localReadLimit?: number) =>
    handleFoundationOwnerRoute({
      request: new NextRequest("https://verifymzansi.com/api/test"),
      log: createLogger("test"),
      action,
      mutate: false,
      unavailableMessage: "unavailable",
      signInMessage: "sign in",
      command: async () => ({ ok: true }),
      refusal: () => null,
      localReadLimit,
    });
  const checked = () => mocks.check.mock.calls.map(([options]) => [options.key, options.action]);

  beforeEach(() => {
    mocks.check.mockReset().mockResolvedValue({ limited: false });
    mocks.local.mockReset().mockReturnValue({ limited: false });
  });

  it("checks the address ceiling, then the member", async () => {
    expect((await run("inbox:read")).status).toBe(200);
    expect(checked()).toEqual([
      ["shared-address", "inbox:read:address"],
      [mocks.accountId, "inbox:read"],
    ]);
  });

  it("refuses a member who is over their own limit", async () => {
    mocks.check.mockImplementation(async ({ action }: { action: string }) => ({
      limited: action === "inbox:read",
      retryAfter: 60,
    }));
    expect((await run("inbox:read")).status).toBe(429);
  });

  it("keeps staff actions on one check", async () => {
    expect((await run("admin:queue")).status).toBe(200);
    expect(checked()).toEqual([["shared-address", "admin:queue"]]);
  });

  it("keeps quick local reads off the shared limiter", async () => {
    expect((await run("inbox:read", 60)).status).toBe(200);
    expect(mocks.local).toHaveBeenCalledWith("shared-address", "inbox:read", 60);
    expect(mocks.check).not.toHaveBeenCalled();
  });
});
