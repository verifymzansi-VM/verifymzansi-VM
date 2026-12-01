import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FilteredQueue, filterQueue } from "./queue-toolbar";

const now = Date.parse("2026-12-01T12:00:00Z");
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const rows = [
  { key: "a", text: "Blue bicycle", createdAt: hoursAgo(5) },
  { key: "b", text: "Red couch", createdAt: hoursAgo(30) },
  { key: "c", text: "Blue kettle", createdAt: hoursAgo(80) },
];
const keys = (list: typeof rows) => list.map((r) => r.key);
const text = (r: (typeof rows)[number]) => r.text;
const at = (r: (typeof rows)[number]) => r.createdAt;

describe("filterQueue", () => {
  it("puts the oldest first", () => {
    expect(keys(filterQueue(rows, { query: "", age: "all" }, text, at, now))).toEqual([
      "c",
      "b",
      "a",
    ]);
  });

  it("searches the row text without regard to case", () => {
    expect(keys(filterQueue(rows, { query: " BLUE ", age: "all" }, text, at, now))).toEqual([
      "c",
      "a",
    ]);
  });

  it("keeps items waiting over 1 day or over 3 days", () => {
    expect(keys(filterQueue(rows, { query: "", age: "1d" }, text, at, now))).toEqual(["c", "b"]);
    expect(keys(filterQueue(rows, { query: "", age: "3d" }, text, at, now))).toEqual(["c"]);
  });
});

describe("FilteredQueue", () => {
  it("filters server-rendered rows and says when nothing matches", () => {
    render(
      <FilteredQueue
        rows={rows.map((r) => ({ ...r, node: <span>{r.text}</span> }))}
        loaded={3}
        total={7}
      />
    );
    expect(screen.getByText("Showing the first 3 of 7, oldest first.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search this queue"), { target: { value: "couch" } });
    expect(screen.getByText("Red couch")).toBeInTheDocument();
    expect(screen.queryByText("Blue kettle")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search this queue"), { target: { value: "lamp" } });
    expect(
      screen.getByText("Nothing in this queue matches that search or wait.")
    ).toBeInTheDocument();
  });
});
