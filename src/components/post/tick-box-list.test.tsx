import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MAX_LIST_ITEMS } from "@/lib/forms/business-category-details";
import { TickBoxList } from "./tick-box-list";

const onChange = vi.fn();

function Harness({
  saved = [],
  options = ["Parking", "Free Wi-Fi"],
}: {
  saved?: string[];
  options?: string[];
}) {
  const [value, setValue] = useState(saved);
  return (
    <TickBoxList
      id="amenities"
      label="Amenities"
      hint="Select all."
      options={options.map((name) => ({ value: name, label: name }))}
      value={value}
      onChange={(answers) => {
        onChange(answers);
        setValue(answers);
      }}
    />
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });

describe("TickBoxList", () => {
  beforeEach(() => onChange.mockReset());

  it("ticks and unticks an option", () => {
    render(<Harness />);
    expect(screen.queryByText(/Your other answers/)).toBeNull();
    fireEvent.click(box("Parking"));
    expect(onChange).toHaveBeenLastCalledWith(["Parking"]);
    expect(box("Parking")).toBeChecked();
    fireEvent.click(box("Parking"));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(box("Parking")).not.toBeChecked();
  });

  it("ticks an option from any letter case and unticks every copy of it", () => {
    render(<Harness saved={["free wi-fi", "FREE WI-FI", "Parking"]} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(box("Free Wi-Fi")).toBeChecked();
    fireEvent.click(box("Free Wi-Fi"));
    expect(onChange).toHaveBeenLastCalledWith(["Parking"]);
  });

  it("keeps an answer that is not on the list, visible even after unticking", () => {
    render(<Harness saved={["Free wifi", "Parking"]} />);
    expect(screen.getByText(/Your other answers/)).toBeInTheDocument();
    expect(box("Free wifi")).toBeChecked();
    expect(box("Free Wi-Fi")).not.toBeChecked();
    fireEvent.click(box("Free Wi-Fi"));
    expect(onChange).toHaveBeenLastCalledWith(["Free wifi", "Parking", "Free Wi-Fi"]);
    fireEvent.click(box("Free wifi"));
    expect(onChange).toHaveBeenLastCalledWith(["Parking", "Free Wi-Fi"]);
    fireEvent.click(box("Free wifi"));
    expect(onChange).toHaveBeenLastCalledWith(["Parking", "Free Wi-Fi", "Free wifi"]);
  });

  it("keeps the box of an answer that left the list when the options changed", () => {
    const { rerender } = render(<Harness options={["Wine Tours"]} />);
    fireEvent.click(box("Wine Tours"));
    rerender(<Harness options={["Bush Walks"]} />);
    expect(box("Wine Tours")).toBeChecked();
    fireEvent.click(box("Wine Tours"));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(box("Wine Tours")).not.toBeChecked();
    fireEvent.click(box("Wine Tours"));
    expect(onChange).toHaveBeenLastCalledWith(["Wine Tours"]);
  });

  it("shows an option's name and saves its value", () => {
    const save = vi.fn();
    render(
      <TickBoxList
        id="backup"
        label="Backup"
        options={[
          { value: "water_tanks", label: "Water tanks" },
          { value: "generator", label: "Generator" },
        ]}
        value={["water_tanks"]}
        onChange={save}
      />
    );
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(box("Water tanks")).toBeChecked();
    fireEvent.click(box("Generator"));
    expect(save).toHaveBeenLastCalledWith(["water_tanks", "generator"]);
    fireEvent.click(box("Water tanks"));
    expect(save).toHaveBeenLastCalledWith([]);
  });

  it("stops at the number of answers a save keeps", () => {
    const saved = Array.from({ length: MAX_LIST_ITEMS }, (_, i) => `Answer ${i + 1}`);
    render(<Harness saved={saved} />);
    expect(box("Parking")).toBeDisabled();
    expect(screen.getByText(/You can save up to 30 answers/)).toBeInTheDocument();
    fireEvent.click(box("Answer 1"));
    expect(box("Parking")).toBeEnabled();
  });
});
