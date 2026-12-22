import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TOURISM_CATEGORY_GROUPS, TOURISM_SUBCATEGORIES } from "@/lib/constants/categories";
import { PromotionFilterPanel, type PromotionFilterState } from "./promotion-filter-panel";

function renderPanel(
  filters: PromotionFilterState = {},
  activeTab: "all" | "tourism" | "events" = "tourism"
) {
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
    <PromotionFilterPanel
      filters={filters}
      activeTab={activeTab}
      cities={filters.province ? ["Johannesburg", "Pretoria"] : []}
      businessMap={new Map([["business-1", "Fix Fast"]])}
      {...handlers}
    />
  );

  return handlers;
}

describe("PromotionFilterPanel", () => {
  it("does not render a search field", () => {
    renderPanel();

    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
  });

  it("does not render the promotion type selector in the secondary filter panel", () => {
    renderPanel();

    expect(screen.queryByLabelText("Promotion type")).not.toBeInTheDocument();
  });

  it("reveals event-state filtering when the tab is events", () => {
    const handlers = renderPanel({ type: "event", eventState: "upcoming" }, "events");

    expect(screen.getByLabelText("When")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("When"), { target: { value: "ended" } });
    expect(handlers.onEventStateChange).toHaveBeenCalledWith("ended");
  });

  it("renders active chips and clears all when filters are present", () => {
    const handlers = renderPanel(
      {
        query: "sale",
        type: "event",
        businessId: "business-1",
      },
      "events"
    );

    expect(screen.getByText("sale")).toBeInTheDocument();
    // type=event is implied by the Events tab, so it is not a removable chip there.
    expect(
      screen.queryByRole("button", { name: /remove promotion type filter/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText(/fix fast/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /clear all/i }));
    expect(handlers.onClearAll).toHaveBeenCalled();
  });

  it("removes the whole location in one change, so the province cannot come back", () => {
    const handlers = renderPanel({ province: "Gauteng", city: "Pretoria" });

    fireEvent.click(screen.getByRole("button", { name: /remove promotion location filter/i }));
    expect(handlers.onProvinceChange).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(handlers.onCityChange).not.toHaveBeenCalled();
  });

  it("does not show filters as active on a fresh Events tab", () => {
    renderPanel({ type: "event" }, "events");

    expect(screen.queryByRole("button", { name: /clear all/i })).not.toBeInTheDocument();
  });

  it("shows the type chip outside the Events tab", () => {
    const handlers = renderPanel({ type: "event" }, "tourism");

    fireEvent.click(screen.getByRole("button", { name: /remove promotion type filter/i }));
    expect(handlers.onTypeChange).toHaveBeenCalledWith(undefined);
  });

  it("shows subcategory dropdown on tourism tab", () => {
    renderPanel({}, "tourism");

    expect(screen.getByLabelText("Tourism category")).toBeInTheDocument();
    expect(screen.queryByLabelText("Event category")).not.toBeInTheDocument();
  });

  it("shows event type dropdown on events tab", () => {
    renderPanel({}, "events");

    expect(screen.getByLabelText("Event category")).toBeInTheDocument();
    expect(screen.queryByLabelText("Tourism category")).not.toBeInTheDocument();
  });

  it("asks for tourism or events before offering a category on the All tab", () => {
    const handlers = renderPanel({}, "all");
    const question = screen.getByRole("group", { name: "What are you looking for?" });

    expect(screen.getByLabelText("Category")).toBeDisabled();
    expect(screen.getByLabelText("Category")).toHaveDisplayValue("Choose Tourism or Events first");
    for (const radio of within(question).getAllByRole("radio")) expect(radio).not.toBeChecked();

    fireEvent.click(within(question).getByRole("radio", { name: "Events" }));
    expect(handlers.onSectionChange).toHaveBeenCalledWith("events");
  });

  it("keeps the question answered and offers every tourism category in the form's groups", () => {
    renderPanel({}, "tourism");

    expect(screen.getByRole("radio", { name: "Tourism" })).toBeChecked();
    const select = screen.getByLabelText("Tourism category");
    expect(Array.from(select.querySelectorAll("optgroup")).map((group) => group.label)).toEqual(
      TOURISM_CATEGORY_GROUPS.map((group) => group.label)
    );
    // A category left out of the groups would vanish from the form and the filters.
    expect(
      within(select)
        .getAllByRole<HTMLOptionElement>("option")
        .map((option) => option.value)
        .filter(Boolean)
        .sort()
    ).toEqual(TOURISM_SUBCATEGORIES.map((option) => option.value).sort());
  });

  it("shows the chosen category's own details, and none before a category", () => {
    renderPanel();
    expect(screen.queryByRole("group", { name: /details/i })).not.toBeInTheDocument();
    cleanup();

    renderPanel({ subcategory: "hotel_resort" });
    const stay = screen.getByRole("group", { name: "Hotel / Resort details" });
    expect(within(stay).getByLabelText("Room type")).toBeInTheDocument();
    expect(within(stay).getByLabelText("Number of guests")).toBeInTheDocument();
    expect(within(stay).queryByLabelText("Vehicle type")).not.toBeInTheDocument();
    cleanup();

    renderPanel({ subcategory: "car_rental_tourism" });
    expect(screen.getByLabelText("Vehicle type")).toBeInTheDocument();
    expect(screen.queryByLabelText("Room type")).not.toBeInTheDocument();
    cleanup();

    renderPanel({}, "all");
    expect(screen.queryByRole("group", { name: /details/i })).not.toBeInTheDocument();
  });

  it("asks the highest event price only for paid entry", () => {
    const handlers = renderPanel({}, "events");
    expect(screen.queryByLabelText("Highest entry price")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "paid" } });
    expect(handlers.onDetailChange).toHaveBeenCalledWith("entry", "paid");
    cleanup();

    renderPanel({ details: { entry: "paid" } }, "events");
    expect(screen.getByLabelText("Highest entry price")).toBeInTheDocument();
  });

  it("applies a price when it is finished, a day when it is complete", () => {
    const handlers = renderPanel({ details: { entry: "paid" } }, "events");
    const price = screen.getByLabelText("Highest entry price");
    fireEvent.change(price, { target: { value: "250.75" } });
    expect(handlers.onDetailChange).not.toHaveBeenCalled();
    fireEvent.blur(price);
    expect(handlers.onDetailChange).toHaveBeenLastCalledWith("max_price", "251");
    fireEvent.change(price, { target: { value: "300" } });
    fireEvent.keyDown(price, { key: "Enter" });
    expect(handlers.onDetailChange).toHaveBeenLastCalledWith("max_price", "300");

    handlers.onDetailChange.mockClear();
    const day = screen.getByLabelText("Event date");
    expect(day).toHaveAttribute("min", expect.stringMatching(/^20\d{2}-\d{2}-\d{2}$/));
    // The year is still being typed.
    fireEvent.change(day, { target: { value: "0002-12-24" } });
    expect(handlers.onDetailChange).not.toHaveBeenCalled();
    expect(day).toHaveValue("0002-12-24");
    fireEvent.blur(day);
    expect(day).toHaveValue("");
    fireEvent.change(day, { target: { value: "2026-12-24" } });
    expect(handlers.onDetailChange).toHaveBeenCalledWith("event_date", "2026-12-24");
  });

  it("ticks amenities together and removes them one by one", () => {
    const handlers = renderPanel({
      subcategory: "hotel_resort",
      details: { amenities: "Parking,Garden", pets_allowed: "true", max_price: "1500" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Swimming pool" }));
    expect(handlers.onDetailChange).toHaveBeenLastCalledWith(
      "amenities",
      "Parking,Garden,Swimming pool"
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Parking filter" }));
    expect(handlers.onDetailChange).toHaveBeenLastCalledWith("amenities", "Garden");
    fireEvent.click(screen.getByRole("button", { name: "Remove Pets allowed filter" }));
    expect(handlers.onDetailChange).toHaveBeenLastCalledWith("pets_allowed", undefined);
    expect(screen.getByRole("button", { name: /Remove Up to R1.500 filter/ })).toBeInTheDocument();
  });
});
