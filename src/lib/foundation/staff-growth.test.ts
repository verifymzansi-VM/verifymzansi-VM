/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { growthPostHref, readStaffGrowth } from "./staff-growth";
import { growthFixture } from "@/test/staff-growth";

const apiAnswering = (data: unknown, error: unknown = null) => {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { rpc, api: { rpc } as unknown as FoundationAuthenticatedApi };
};

describe("the admin Home's growth figures", () => {
  it("reads them with one command", async () => {
    const { rpc, api } = apiAnswering(growthFixture());
    expect(await readStaffGrowth(api)).toEqual(growthFixture());
    expect(rpc).toHaveBeenCalledExactlyOnceWith("get_staff_growth_overview", {}, { get: false });
  });

  it("refuses an answer that is short of days or carries anything else", async () => {
    const short = growthFixture();
    short.views.daily.pop();
    await expect(readStaffGrowth(apiAnswering(short).api)).rejects.toThrow();
    const extra = { ...growthFixture(), owner_id: "someone" };
    await expect(readStaffGrowth(apiAnswering(extra).api)).rejects.toThrow();
  });

  it("fails when the database refuses, or has no such command yet", async () => {
    for (const code of ["42501", "PGRST202"])
      await expect(readStaffGrowth(apiAnswering(null, { code }).api)).rejects.toThrow();
  });

  it("links a post to its public page", () => {
    expect(growthPostHref({ id: "a", area: "market" })).toBe("/listing/a");
    expect(growthPostHref({ id: "b", area: "business" })).toBe("/mzansi-business/b");
    expect(growthPostHref({ id: "c", area: "tourism_events" })).toBe("/tourism-events/c");
  });
});
