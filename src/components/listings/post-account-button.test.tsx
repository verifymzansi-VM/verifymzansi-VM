import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PostAccountButton } from "./post-account-button";
import { emptySlotsInArea } from "@/lib/dashboard/slot-capacity";

vi.mock("@/components/billing/subscribe-button", () => ({
  SubscribeButton: ({ planName }: { planName: string }) => (
    <button type="button">Pay for {planName}</button>
  ),
}));

const href = "/post/create-tourism?business_id=b1";

describe("PostAccountButton", () => {
  it("goes straight to the form when the owner has an empty slot", () => {
    render(
      <PostAccountButton
        accountTitle="Xpresso"
        area="PROMOTIONS_EVENTS"
        postHref={href}
        emptySlots={15}
      />
    );
    const link = screen.getByRole("link", { name: "New tourism post from Xpresso" });
    expect(link).toHaveAttribute("href", href);
    expect(link).toHaveTextContent("New tourism post");
    expect(screen.queryByText(/Pay for/)).not.toBeInTheDocument();
  });

  it("explains why it offers slots, offers a free event, and states each term", () => {
    render(
      <PostAccountButton
        accountTitle="Xpresso"
        area="PROMOTIONS_EVENTS"
        postHref={href}
        freePostHref={`${href}&type=event`}
        emptySlots={0}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "New tourism post from Xpresso" }));
    expect(screen.getByText("No empty slot for Tourism & Events")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Post a free event" })).toHaveAttribute(
      "href",
      `${href}&type=event`
    );
    expect(screen.getByText("30 days")).toBeInTheDocument();
    expect(screen.getByText(/^90 days · R\d+ per 30 days$/)).toBeInTheDocument();
    expect(screen.getByText(/^180 days · R\d+ per 30 days$/)).toBeInTheDocument();
    // Only the section the post goes in.
    expect(screen.queryByText(/Mzansi Market/)).not.toBeInTheDocument();
  });
});

describe("emptySlotsInArea", () => {
  const slot = (
    area: string | null,
    slotCapacity: number,
    activeUsage: number,
    status = "active"
  ) => ({
    area,
    status,
    slotCapacity,
    activeUsage,
  });

  it("counts empty slots in the section and slots that cover every section", () => {
    const entries = [
      slot(null, 25, 10),
      slot("PROMOTIONS_EVENTS", 1, 0),
      slot("MZANSI_MARKET", 3, 0),
      slot(null, 5, 0, "expired"),
      slot("PROMOTIONS_EVENTS", 2, 3),
    ];
    expect(emptySlotsInArea(entries, "PROMOTIONS_EVENTS")).toBe(16);
    expect(emptySlotsInArea(entries, "MZANSI_MARKET")).toBe(18);
    expect(emptySlotsInArea([], "MZANSI_BUSINESS")).toBe(0);
  });
});
