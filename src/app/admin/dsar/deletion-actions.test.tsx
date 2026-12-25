import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));
vi.mock("@/lib/utils/csrf", () => ({ withCsrfHeaders: (h: Record<string, string>) => h }));

import { DeletionActions } from "./deletion-actions";

const requestId = "22222222-2222-4222-8222-222222222222";
const refundId = "33333333-3333-4333-8333-333333333333";
const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
const sent = () =>
  JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

describe("DeletionActions", () => {
  it("erases only after ERASE is typed", async () => {
    render(
      <DeletionActions
        requestId={requestId}
        revision={4}
        canErase
        canDecide={false}
        refunds={[]}
        decidedRefundId={null}
        suggestedCents={26970}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Erase account" }));
    const confirm = screen.getAllByRole("button", { name: "Erase account" }).at(-1)!;
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type ERASE"), { target: { value: "erase" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type ERASE"), { target: { value: "ERASE" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toEqual({ requestId, action: "erase", revision: 4, confirmation: "ERASE" });
  });

  it("forgets ERASE when the dialog is cancelled", () => {
    render(
      <DeletionActions
        requestId={requestId}
        revision={4}
        canErase
        canDecide={false}
        refunds={[]}
        decidedRefundId={null}
        suggestedCents={26970}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Erase account" }));
    fireEvent.change(screen.getByLabelText("Type ERASE"), { target: { value: "ERASE" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Erase account" }));
    expect(screen.getByLabelText("Type ERASE")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Type ERASE"), { target: { value: "ERASE" } });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Erase account" }));
    expect(screen.getByLabelText("Type ERASE")).toHaveValue("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses a recorded refund as the credit, or records no credit due with a reason", async () => {
    render(
      <DeletionActions
        requestId={requestId}
        revision={4}
        canErase={false}
        canDecide
        refunds={[{ id: refundId, amountCents: 26970, status: "applied" }]}
        decidedRefundId={null}
        suggestedCents={26970}
      />
    );
    expect(screen.getByRole("link", { name: "Record credit" })).toHaveAttribute(
      "href",
      "/admin/payments"
    );
    fireEvent.click(screen.getByRole("button", { name: "Use this refund" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toEqual({ requestId, action: "credited", refundId });

    fetchMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "No credit due" }));
    const record = screen.getByRole("button", { name: "Record" });
    expect(record).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "A company account" },
    });
    fireEvent.click(record);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual({ requestId, action: "none_due", reason: "A company account" });
  });

  it("asks why when the refund is less than the suggested credit", async () => {
    render(
      <DeletionActions
        requestId={requestId}
        revision={4}
        canErase={false}
        canDecide
        refunds={[{ id: refundId, amountCents: 1000, status: "applied" }]}
        decidedRefundId={null}
        suggestedCents={26970}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Use this refund" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Credit below the suggested one")).toBeInTheDocument();
    const record = screen.getByRole("button", { name: "Record" });
    expect(record).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "The member agreed to a lower credit" },
    });
    fireEvent.click(record);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual({
      requestId,
      action: "credited",
      refundId,
      reason: "The member agreed to a lower credit",
    });
  });

  it("shows nothing when there is no step to take", () => {
    const { container } = render(
      <DeletionActions
        requestId={requestId}
        revision={4}
        canErase={false}
        canDecide={false}
        refunds={[]}
        decidedRefundId={null}
        suggestedCents={26970}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
