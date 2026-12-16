import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_ARM_MS, DeletePostButton } from "./delete-post-button";

const refresh = vi.fn();
const toast = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

const ok = (body: unknown = {}) => ({ ok: true, json: async () => body });

function renderButton(contentType: "listing" | "business" = "listing") {
  render(
    <DeletePostButton
      itemId="post-1"
      area={contentType === "business" ? "MZANSI_BUSINESS" : "MZANSI_MARKET"}
      expectedRevision={3}
      contentType={contentType}
    />
  );
}

async function waitUntilArmed() {
  await act(async () => {
    vi.advanceTimersByTime(CONFIRM_ARM_MS);
  });
}

describe("DeletePostButton", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    refresh.mockReset();
    toast.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("warns that a delete can't be undone and confirms it once the list has reloaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok()));
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText("This can't be undone.")).toBeInTheDocument();
    await waitUntilArmed();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Post deleted" }))
    );
    expect(refresh).toHaveBeenCalled();
    // The Delete button does not come back while the row is on its way out.
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Deleted");
  });

  it("still says Post deleted when the reloaded list removes the row", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok()));
    const view = render(
      <DeletePostButton
        itemId="post-1"
        area="MZANSI_MARKET"
        expectedRevision={3}
        contentType="listing"
      />
    );
    // The refresh is still running when the reloaded list arrives without the
    // post: its row (and this button) leaves in that same render.
    refresh.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitUntilArmed();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Deleting"));
    expect(toast).not.toHaveBeenCalled();
    view.unmount();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Post deleted" }));
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("puts Keep it where Delete was and ignores a confirm click straight after opening", () => {
    const fetchMock = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal("fetch", fetchMock);
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveTextContent("Keep it");
    expect(buttons[0]).toHaveFocus();
    // A double-click on Delete: the second click lands before the button is armed.
    const confirm = screen.getByRole("button", { name: "Yes, delete" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends one delete however many times Yes, delete is clicked", async () => {
    let resolve: (value: unknown) => void = () => {};
    const fetchMock = vi.fn().mockReturnValue(new Promise((r) => (resolve = r)));
    vi.stubGlobal("fetch", fetchMock);
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitUntilArmed();
    const confirm = screen.getByRole("button", { name: "Yes, delete" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await act(async () => resolve(ok()));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("warns before deleting a business that holds a badge or has a check open", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        stickers: {
          idReviewed: true,
          cipc: { verifiedAt: "2026-12-01T10:00:00Z", expiresAt: "2027-12-01T10:00:00Z" },
          seen: null,
        },
        cases: [
          {
            kind: "seen",
            status: "pending",
            reasonCode: null,
            note: null,
            createdAt: "2026-12-10T10:00:00Z",
            decidedAt: null,
            expiresAt: null,
          },
        ],
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    renderButton("business");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/businesses/post-1/verification",
      expect.objectContaining({ cache: "no-store" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This business has the CIPC registered badge and a Viewed by VerifyMzansi check in progress."
    );
  });

  it("still warns, and still lets the owner delete, when a business's badges cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    renderButton("business");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Deleting a business removes any badge or check on it."
    );
    await waitUntilArmed();
    expect(screen.getByRole("button", { name: "Yes, delete" })).toBeEnabled();
  });
});
