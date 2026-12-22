import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PromotionFilterDrawer } from "./promotion-filter-drawer";
import type { PromotionFilterState } from "./promotion-filter-panel";

function renderDrawer(filters: PromotionFilterState, activeTab: "all" | "tourism" | "events") {
  const handlers = {
    onSectionChange: vi.fn(),
    onTypeChange: vi.fn(),
    onCategoryChange: vi.fn(),
    onSubcategoryChange: vi.fn(),
    onEventTypeChange: vi.fn(),
    onProvinceChange: vi.fn(),
    onCityChange: vi.fn(),
    onEventStateChange: vi.fn(),
    onClearQuery: vi.fn(),
    onClearAll: vi.fn(),
    onDetailChange: vi.fn(),
  };
  render(
    <PromotionFilterDrawer
      filters={filters}
      activeTab={activeTab}
      cities={[]}
      businessMap={new Map()}
      {...handlers}
    />
  );
  return handlers;
}

const openFilters = () =>
  fireEvent.click(screen.getByRole("button", { name: /open tourism and events filters/i }));

describe("PromotionFilterDrawer", () => {
  it("does not count or list the Events tab itself as a filter", () => {
    renderDrawer({ type: "event" }, "events");

    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    openFilters();
    expect(screen.queryByRole("button", { name: /clear all/i })).not.toBeInTheDocument();
  });

  it("stays open after Tourism or Events is chosen, so a category can follow", () => {
    const handlers = renderDrawer({}, "all");

    openFilters();
    fireEvent.click(screen.getByRole("radio", { name: "Events" }));
    expect(handlers.onSectionChange).toHaveBeenCalledWith("events");
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
  });

  it("removes the whole location in one change", () => {
    const handlers = renderDrawer({ province: "Gauteng", city: "Pretoria" }, "tourism");

    fireEvent.click(screen.getByRole("button", { name: /remove.*pretoria, gauteng/i }));
    expect(handlers.onProvinceChange).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(handlers.onCityChange).not.toHaveBeenCalled();
  });

  it("counts, lists and removes the detail filters of the chosen category", () => {
    const handlers = renderDrawer(
      { subcategory: "hotel_resort", details: { sleeps: "4", amenities: "Parking,Garden" } },
      "tourism"
    );

    expect(
      screen.getByRole("button", { name: /open tourism and events filters/i })
    ).toHaveTextContent("4");
    fireEvent.click(screen.getByRole("button", { name: "Remove Garden filter" }));
    expect(handlers.onDetailChange).toHaveBeenCalledWith("amenities", "Parking");
    openFilters();
    fireEvent.change(screen.getByLabelText("Number of guests"), { target: { value: "6" } });
    expect(handlers.onDetailChange).toHaveBeenCalledWith("sleeps", "6");
  });
});
