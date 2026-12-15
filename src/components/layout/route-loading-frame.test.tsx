import { describe, expect, it } from "vitest";
import { pickSectionFrame, type SectionFrames } from "./route-loading-frame";

const frames = new Proxy({} as SectionFrames, { get: (_target, key) => String(key) });

describe("pickSectionFrame", () => {
  it.each([
    ["/", "home"],
    ["/login", "auth"],
    ["/auth/callback", "auth"],
    ["/mzansi-market", "market"],
    ["/mzansi-business", "market"],
    ["/mzansi-business/abc", "businessDetail"],
    ["/promotions", "market"],
    ["/promotions/events", "promotionEvents"],
    ["/tourism-events", "tourism"],
    ["/tourism-events/abc", "tourismDetail"],
    ["/dashboard", "dashboard"],
    ["/dashboard/leads", "dashboardLeads"],
    ["/dashboard/profile/security", "dashboardProfile"],
    ["/admin/users", "admin"],
    ["/verification", "verification"],
    ["/dsar", "dsar"],
  ])("%s uses the %s frame", (path, frame) => {
    expect(pickSectionFrame(path, frames)).toBe(frame);
  });

  it.each(["/about", "/loginx", "/listing/abc", "/video-mode", "/dashboardx"])(
    "%s has no section frame",
    (path) => {
      expect(pickSectionFrame(path, frames)).toBeUndefined();
    }
  );
});
