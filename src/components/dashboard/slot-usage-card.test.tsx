import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SlotUsageCard, type SlotUsageEntry } from "./slot-usage-card";

const entry: SlotUsageEntry = {
  id: "00000000-0000-4000-8000-000000000001",
  source: "FREE_CREDIT",
  area: null,
  planName: null,
  status: "active",
  slotCapacity: 2,
  activeUsage: 1,
  activationCount: 1,
  activationLimitTotal: null,
  activationLimitPerPeriod: 8,
  activationPeriodDays: 30,
  periodActivations: 1,
  startsAt: "2026-11-22T10:00:00Z",
  expiresAt: "2026-12-22T10:00:00Z",
  autoRenew: false,
  sponsored: false,
};

describe("SlotUsageCard", () => {
  it("names free slots once, says they are never charged, with their end date", () => {
    render(<SlotUsageCard entries={[entry]} />);
    expect(screen.getAllByText("Free slots from VerifyMzansi")).toHaveLength(1);
    expect(screen.getByText("Never charged · All sections")).toBeInTheDocument();
    expect(screen.getByText(/1/, { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("until 22 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("Does not renew automatically")).toBeInTheDocument();
  });

  it("calls slots given by staff the same, once, and keeps a paid plan's source", () => {
    const { unmount } = render(<SlotUsageCard entries={[{ ...entry, source: "ADMIN_GRANT" }]} />);
    expect(screen.getAllByText(/Free slots from VerifyMzansi/)).toHaveLength(1);
    expect(screen.getByText("Never charged · All sections")).toBeInTheDocument();
    unmount();

    render(
      <SlotUsageCard entries={[{ ...entry, source: "RETAIL_PAID", planName: "Market month" }]} />
    );
    expect(screen.getByText("Market month")).toBeInTheDocument();
    expect(screen.getByText("Paid slot · All sections")).toBeInTheDocument();
  });

  it("shows 25 equal grants as one card, and grants ending on other days apart", () => {
    const grants = Array.from({ length: 25 }, (_, n) => ({
      ...entry,
      id: `00000000-0000-4000-8000-${String(n + 10).padStart(12, "0")}`,
      slotCapacity: 1,
      activeUsage: n < 3 ? 1 : 0,
      // Same day in South Africa, different times.
      expiresAt: `2027-02-12T${String(n % 20).padStart(2, "0")}:00:00+02:00`,
    }));
    const { unmount } = render(<SlotUsageCard entries={grants} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/of 25 slots in use/)).toBeInTheDocument();
    expect(screen.getByText("3", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("until 12 Feb 2027")).toBeInTheDocument();
    // Activations are counted per grant: not shown for a group.
    expect(screen.queryByText(/new posts used/)).toBeNull();
    unmount();

    render(
      <SlotUsageCard
        entries={[grants[0], { ...grants[1], expiresAt: "2027-02-13T10:00:00+02:00" }]}
      />
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
