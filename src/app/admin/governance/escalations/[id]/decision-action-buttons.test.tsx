import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DecisionActionButtons } from "./decision-action-buttons";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));
afterEach(() => vi.unstubAllGlobals());

it("asks staff to confirm it's them when the last code is too old", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ code: "step_up_required" }, { status: 403 }))
  );
  render(<DecisionActionButtons decisionId="decision-1" payloadVersion={1} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Checked the evidence" } });
  fireEvent.click(screen.getByRole("button", { name: /approve/i }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith(
      "/staff/two-step?confirm=1&next=%2Fadmin%2Fgovernance%2Fescalations%2Fdecision-1"
    )
  );
  expect(screen.queryByRole("alert")).toBeNull();
});
