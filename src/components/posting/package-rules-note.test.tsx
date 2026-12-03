import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { PackageRulesNote } from "./package-rules-note";
it("shows only currently enforced rules on source edit screens", () => {
  render(<PackageRulesNote kind="listing" />);
  expect(
    screen.getByText(
      "This post can have 2 approved edits for every 30 days of its slot. It stays visible while we check an edit."
    )
  ).toBeInTheDocument();
  expect(screen.queryByText(/one price change a day/i)).not.toBeInTheDocument();
});
it("requires explicit foundation selection for the agreed expanded allowances", () => {
  render(<PackageRulesNote kind="listing" policy="foundation" />);
  expect(screen.getByText(/up to 2, 6 or 12 approved edits/)).toBeInTheDocument();
  expect(screen.getByText(/One price change a day/)).toBeInTheDocument();
});
it("gives events their own short line on the edit screen", () => {
  render(<PackageRulesNote kind="event" />);
  expect(
    screen.getByText("This event can be edited twice. It stays visible while we check an edit.")
  ).toBeInTheDocument();
});
