import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";

const { GrowthSection, redirect } = vi.hoisted(() => ({
  GrowthSection: vi.fn(() => <section>Growth figures</section>),
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/components/admin/home/growth-section", () => ({
  GrowthSection,
  GrowthSkeleton: () => null,
}));

import GrowthPage from "./page";

describe("Growth page", () => {
  beforeEach(() => {
    staffGuard.reset();
    vi.clearAllMocks();
  });

  it("shows an admin the figures", async () => {
    render(await GrowthPage());
    expect(staffGuard.requireStaff).toHaveBeenCalledWith("payments:view");
    expect(screen.getByRole("heading", { level: 1, name: "Growth" })).toBeInTheDocument();
    expect(screen.getByText("Growth figures")).toBeInTheDocument();
  });

  it.each(["moderator", "governance_controller"] as const)(
    "sends a %s to Home before any figure is read, even with the page's capability",
    async (role) => {
      staffGuard.as(role);
      await expect(GrowthPage()).rejects.toThrow("NEXT_REDIRECT");
      expect(redirect).toHaveBeenCalledWith("/admin");
      expect(GrowthSection).not.toHaveBeenCalled();
    }
  );

  it("sends staff without the capability to Home", async () => {
    staffGuard.deny("capability");
    await expect(GrowthPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/admin");
  });
});
