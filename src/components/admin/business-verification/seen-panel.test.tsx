import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SeenPanel } from "./seen-panel";

vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

const VIEWER = "00000000-0000-4000-8000-000000000002";
const base = {
  caseId: "00000000-0000-4000-8000-000000000001",
  updatedAt: "2026-12-01T10:00:00Z",
  ownerLegalName: null,
  viewerId: VIEWER,
  blocked: false,
  onDone: () => undefined,
};

describe("SeenPanel", () => {
  it("shows the booking rows and form on an open case", () => {
    render(<SeenPanel {...base} seen={{ method: "visit", slots: [] }} />);
    expect(screen.getByText("Requested hour")).toBeInTheDocument();
    expect(screen.getByText("Not yet")).toBeInTheDocument();
    expect(screen.getByText("Photos")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Date/ })).toBeInTheDocument();
  });

  it("shows only what is kept on a closed case whose details were cleared", () => {
    render(<SeenPanel {...base} open={false} seen={{ method: "visit", slots: [], photos: [] }} />);
    expect(screen.getByText("In-person visit")).toBeInTheDocument();
    expect(screen.queryByText("Requested hour")).toBeNull();
    expect(screen.queryByText("Booked")).toBeNull();
    expect(screen.queryByText("Photos")).toBeNull();
    expect(screen.queryByRole("combobox", { name: /Date/ })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("No visit details are kept for this case.")).toBeInTheDocument();
  });

  it("keeps the rows that still hold something on a closed case", () => {
    render(
      <SeenPanel
        {...base}
        open={false}
        seen={{
          method: "video",
          slots: ["Mon 10:00"],
          assignedTo: VIEWER,
          photos: [{ id: "p1", by: VIEWER } as never],
        }}
      />
    );
    expect(screen.getByText("Mon 10:00")).toBeInTheDocument();
    expect(screen.getByText("Photos")).toBeInTheDocument();
    expect(screen.queryByText("Booked")).toBeNull();
    expect(screen.queryByText(/Add a photo/)).toBeNull();
    expect(screen.queryByText("No visit details are kept for this case.")).toBeNull();
  });
});
