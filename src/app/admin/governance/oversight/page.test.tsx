import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";
import GovernanceOversightPage from "./page";

const { readGovernanceMetrics } = vi.hoisted(() => ({ readGovernanceMetrics: vi.fn() }));
vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);
vi.mock("@/lib/services/governance-metrics", () => ({ readGovernanceMetrics }));
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

describe("GovernanceOversightPage", () => {
  beforeEach(() => staffGuard.reset());

  it("shows the total once, with the rates", async () => {
    readGovernanceMetrics.mockResolvedValue({ total: 8, approved: 6, rejected: 1, overridden: 2 });
    render(await GovernanceOversightPage());
    expect(screen.getAllByText("8")).toHaveLength(1);
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
  });

  it("shows an empty state, not 0%, before the first decision", async () => {
    readGovernanceMetrics.mockResolvedValue({ total: 0, approved: 0, rejected: 0, overridden: 0 });
    render(await GovernanceOversightPage());
    expect(screen.getByText(/No decisions yet/)).toBeInTheDocument();
    expect(screen.queryByText("0%")).toBeNull();
  });

  it("keeps the heading when the figures cannot be loaded", async () => {
    readGovernanceMetrics.mockRejectedValue(new Error("down"));
    render(await GovernanceOversightPage());
    expect(screen.getByRole("heading", { name: "Oversight" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
  });
});
