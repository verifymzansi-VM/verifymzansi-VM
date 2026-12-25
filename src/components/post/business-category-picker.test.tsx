/** @vitest-environment jsdom */
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BUSINESS_CATEGORIES } from "@/lib/constants/categories";
import { BusinessCategoryPicker } from "./business-category-picker";

const [first, second] = BUSINESS_CATEGORIES;

function Picker({ start, collapsible }: { start: string; collapsible?: boolean }) {
  const [value, setValue] = useState(start);
  return <BusinessCategoryPicker value={value} onChange={setValue} collapsible={collapsible} />;
}

describe("BusinessCategoryPicker", () => {
  it("shows only the chosen category while editing, and the list on Change", () => {
    render(<Picker start={first.value} collapsible />);
    expect(screen.getByText(first.label)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Change category" }));
    expect(screen.getByRole("searchbox")).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: second.label }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText(second.label)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change category" })).toHaveFocus();
  });

  it("shows the list when nothing is chosen, or when creating", () => {
    const { unmount } = render(<Picker start="" collapsible />);
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
    unmount();
    render(<Picker start={first.value} />);
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
  });
});
