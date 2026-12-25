import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppealResolveForm } from "./appeal-resolve-form";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

const appealId = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const fill = () =>
  fireEvent.change(screen.getByLabelText("Rationale"), {
    target: { value: "The reports were checked again" },
  });
const resolve = () => fireEvent.click(screen.getByRole("button", { name: "Resolve appeal" }));

describe("AppealResolveForm", () => {
  it("has no outcome chosen, and sends nothing until staff choose one", async () => {
    render(<AppealResolveForm appealId={appealId} effectVersion={2} />);
    expect(screen.getByLabelText("Resolution")).toHaveValue("");
    fill();
    resolve();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an outcome.");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Resolution"), { target: { value: "dismissed" } });
    expect(screen.getByText(/recorded as dismissed/)).toBeInTheDocument();
    resolve();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      appealId,
      effectVersion: 2,
      status: "dismissed",
      rationale: "The reports were checked again",
    });
  });

  it("asks staff to confirm it's them when the last code is too old", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: "step_up_required" }), { status: 403 })
    );
    render(<AppealResolveForm appealId={appealId} effectVersion={2} />);
    fireEvent.change(screen.getByLabelText("Resolution"), { target: { value: "upheld" } });
    fill();
    resolve();
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `/staff/two-step?confirm=1&next=${encodeURIComponent(`/admin/governance/appeals/${appealId}`)}`
      )
    );
  });
});
