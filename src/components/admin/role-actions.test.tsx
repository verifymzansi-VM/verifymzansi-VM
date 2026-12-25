import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { refresh, toast } = vi.hoisted(() => ({ refresh: vi.fn(), toast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

import { RoleAssignForm } from "./role-assign-form";
import { RoleChangeReviewActions } from "./role-change-review-actions";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

describe("RoleAssignForm", () => {
  it("names the role in words and says that a promotion needs approval", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "approved" }));
    render(<RoleAssignForm mode="admin" />);
    fireEvent.change(screen.getByLabelText("User email"), {
      target: { value: "person@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("New role"), {
      target: { value: "governance_controller" },
    });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Joins the team" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign role" }));
    const dialog = screen.getByRole("dialog", { name: "Confirm role change" });
    expect(within(dialog).getByText("Governor")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("after another staff member approves it");
    expect(dialog).not.toHaveTextContent("governance_controller");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm role change" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: "Changed to Governor." })
      )
    );
  });
});

describe("RoleChangeReviewActions", () => {
  it("approves only after a confirmation that names the change", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "approved" }));
    render(
      <RoleChangeReviewActions
        decisionId="decision-1"
        payloadVersion={2}
        change="Thando D.: Member to Moderator"
        canApprove
        canWithdraw={false}
        blockedReason={null}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve change" }));
    expect(screen.getByText(/Thando D\.: Member to Moderator/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, approve" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: "approve",
      decisionId: "decision-1",
      payloadVersion: 2,
    });
  });
});
