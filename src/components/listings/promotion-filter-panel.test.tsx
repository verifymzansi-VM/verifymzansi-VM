import { fireEvent, render, screen, within } from "@testing-library/react";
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
});
