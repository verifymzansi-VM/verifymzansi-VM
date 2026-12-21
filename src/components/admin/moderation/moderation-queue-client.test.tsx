import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ModerationQueueClient } from "./moderation-queue-client";
import type { ModerationItem } from "./moderation-preview-panel";
import { QueueClaimsProvider } from "@/components/admin/queue-claims";
import { claimTypeOf } from "@/lib/admin/moderation-items";

const mockRefresh = vi.fn();
const mockWithCsrfHeaders = vi.fn((headers?: HeadersInit) => {
  const nextHeaders = new Headers(headers);
  nextHeaders.set("x-csrf-token", "a".repeat(64));
  return nextHeaders;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

vi.mock("@/lib/utils/media-url", () => ({
  normalizeMediaUrl: (value: string) => value,
}));

vi.mock("@/lib/utils/csrf-client", () => ({
  withCsrfHeaders: (headers?: HeadersInit) => mockWithCsrfHeaders(headers),
}));

// Keeps the sheet content mounted when the sheet is closed, as it is during and
// after the real exit animation, so a panel that still reads a cleared item shows.
vi.mock("@/components/ui/sheet", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Sheet: Pass,
    SheetContent: ({ children }: { children?: ReactNode }) => <div role="dialog">{children}</div>,
    SheetHeader: Pass,
    SheetTitle: Pass,
    SheetDescription: Pass,
    SheetFooter: Pass,
  };
});

vi.mock("./moderation-preview-panel", () => ({
  ModerationPreviewPanel: ({ item }: { item: { title?: string } }) => (
    <div>preview:{item.title}</div>
  ),
}));

// The claimed review fence each decision sends back to the database.
const fence = {
  expectedRevision: 3,
  claimGeneration: "1",
  claimNonce: "33333333-3333-4333-8333-333333333333",
};

const items: ModerationItem[] = [
  {
    id: "listing-1",
    title: "Used iPhone 15",
    status: "pending_moderation",
    foundation: fence,
    created_at: "2026-03-20T08:00:00.000Z",
    category: "electronics",
    owner_id: "user-1",
    area: "MZANSI_MARKET",
    areaLabel: "Mzansi Market",
    itemType: "Listing",
    photos: ["https://example.com/listing.jpg"],
  },
  {
    id: "business-1",
    title: "Nomsa Beauty Studio",
    status: "pending_moderation",
    foundation: fence,
    created_at: "2026-03-20T09:00:00.000Z",
    owner_id: "user-2",
    area: "MZANSI_BUSINESS",
    areaLabel: "Mzansi Business",
    itemType: "Business",
  },
  {
    id: "promotion-1",
    title: "Weekend Sale",
    status: "pending_moderation",
    foundation: fence,
    created_at: "2026-03-20T10:00:00.000Z",
    owner_id: "user-3",
    area: "PROMOTIONS_EVENTS",
    areaLabel: "Tourism & Events",
    itemType: "Promotion",
  },
  {
    id: "edit-1",
    targetId: "listing-1",
    title: "Used iPhone 15 - updated",
    status: "pending",
    foundation: fence,
    created_at: "2026-03-20T11:00:00.000Z",
    owner_id: "user-1",
    area: "MZANSI_MARKET",
    areaLabel: "Mzansi Market",
    itemType: "Listing edit",
    isEditRequest: true,
    current_snapshot: { title: "Used iPhone 15" },
    change_summary: [
      {
        field: "title",
        label: "Title",
        before: "Used iPhone 15",
        after: "Used iPhone 15 - updated",
      },
      {
        field: "price_cents",
        label: "Price",
        before: "1200000",
        after: "1100000",
      },
    ],
  },
];

// Staff decide only the items they hold a claim on.
function renderQueue(queueItems: ModerationItem[]) {
  const claims = Object.fromEntries(
    queueItems.map((item) => [
      `${claimTypeOf(item)}:${item.id}`,
      { mine: true, holderName: "You", expiresAt: "2099-01-01T00:00:00.000Z" },
    ])
  );
  return render(
    <QueueClaimsProvider claims={claims} mustClaim={false} canFree={false}>
      <ModerationQueueClient items={queueItems} />
    </QueueClaimsProvider>
  );
}

function sentBody(call: number) {
  return JSON.parse(vi.mocked(global.fetch).mock.calls[call][1]!.body as string);
}

describe("ModerationQueueClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      })
    );
  });

  it("searches the queue and says when nothing matches", () => {
    renderQueue(items);
    const search = screen.getByRole("searchbox", { name: "Search this queue" });

    fireEvent.change(search, { target: { value: "beauty" } });
    expect(screen.getByText("Nomsa Beauty Studio")).toBeInTheDocument();
    expect(screen.queryByText("Used iPhone 15")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "no such post" } });
    expect(
      screen.getByText("Nothing in this queue matches that search or wait.")
    ).toBeInTheDocument();
  });

  it("hides the area filter when the queue holds one area", () => {
    renderQueue(items.filter((i) => i.area === "MZANSI_MARKET"));
    expect(screen.queryByRole("button", { name: /^All \(/ })).not.toBeInTheDocument();
  });

  it("filters moderation items by area", () => {
    renderQueue(items);

    fireEvent.click(screen.getByRole("button", { name: /Mzansi Business \(1\)/i }));

    expect(screen.getByText("Nomsa Beauty Studio")).toBeInTheDocument();
    expect(screen.queryByText("Used iPhone 15")).not.toBeInTheDocument();
    expect(screen.queryByText("Weekend Sale")).not.toBeInTheDocument();
  });

  it("requires a rejection reason before submitting", async () => {
    renderQueue(items);

    fireEvent.click(screen.getAllByRole("button", { name: /reject/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));

    expect(await screen.findByText(/please provide a rejection reason/i)).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("blocks a miscategorised post with a pre-filled editable reason", async () => {
    renderQueue(items);

    // First card is the electronics listing in Mzansi Market.
    fireEvent.click(screen.getAllByRole("button", { name: /wrong category/i })[0]);

    // Reason is pre-filled and editable.
    const reasonField = screen.getByLabelText(/rejection reason/i);
    expect(reasonField).toHaveValue(
      'Blocked: this post is categorised as "Electronics & Tech" but does not belong in Mzansi Market. Please resubmit it under the correct category.'
    );

    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/admin/content/decide",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(sentBody(0)).toEqual({
      itemId: "listing-1",
      area: "MZANSI_MARKET",
      decision: "reject",
      reason:
        'Blocked: this post is categorised as "Electronics & Tech" but does not belong in Mzansi Market. Please resubmit it under the correct category.',
      ...fence,
    });
  });

  it("submits approve and reject decisions with the exact moderation payload", async () => {
    renderQueue(items);

    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[2]);
    fireEvent.click(screen.getByRole("button", { name: /^Publish$/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenNthCalledWith(
        1,
        "/api/admin/content/decide",
        expect.objectContaining({ method: "POST", headers: expect.any(Headers) })
      );
    });
    expect(sentBody(0)).toEqual({
      itemId: "promotion-1",
      area: "PROMOTIONS_EVENTS",
      decision: "approve",
      ...fence,
    });

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockWithCsrfHeaders).toHaveBeenNthCalledWith(1, {
      "Content-Type": "application/json",
    });

    fireEvent.click(screen.getAllByRole("button", { name: /reject/i })[1]);
    fireEvent.change(screen.getByLabelText(/rejection reason/i), {
      target: { value: "Missing operating hours" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenNthCalledWith(
        2,
        "/api/admin/content/decide",
        expect.objectContaining({ method: "POST", headers: expect.any(Headers) })
      );
    });
    expect(sentBody(1)).toEqual({
      itemId: "business-1",
      area: "MZANSI_BUSINESS",
      decision: "reject",
      reason: "Missing operating hours",
      ...fence,
    });

    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockWithCsrfHeaders).toHaveBeenNthCalledWith(2, {
      "Content-Type": "application/json",
    });
  });

  it("warns before publishing the reviewer's own post, and only then", () => {
    renderQueue([{ ...items[0], own_post: true }, items[1]]);
    const warning = /This is your own post/;
    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[0]);
    expect(screen.getByRole("alert")).toHaveTextContent(warning);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[1]);
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("submits edit review decisions to the content edit endpoint", async () => {
    renderQueue(items);

    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[3]);
    fireEvent.click(screen.getByRole("button", { name: /^Publish$/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/admin/content-edits/decide",
        expect.objectContaining({ method: "POST", headers: expect.any(Headers) })
      );
    });
    expect(sentBody(0)).toEqual({ requestId: "edit-1", decision: "approve", ...fence });
  });

  it("surfaces changed fields on edit request cards", () => {
    renderQueue(items);

    expect(screen.getByText("2 changed")).toBeInTheDocument();
    expect(screen.getByText("Updates: Title, Price")).toBeInTheDocument();
  });

  it("uses a horizontally scrollable preview wrapper in the review sheet", () => {
    renderQueue(items);

    fireEvent.click(screen.getAllByRole("button", { name: /review/i })[0]);

    const previewNode = screen.getByText("preview:Used iPhone 15");
    const wrapper = previewNode.parentElement;

    expect(wrapper).toHaveClass("overflow-x-auto");
    expect(wrapper).not.toHaveClass("overflow-hidden");
  });

  it("keeps the moderation action row width-constrained so buttons stay visible", () => {
    renderQueue(items);

    const reviewButton = screen.getAllByRole("button", { name: /review/i })[0];
    const actionRow = reviewButton.parentElement;

    expect(actionRow).toHaveClass("min-w-0");
    expect(actionRow).toHaveClass("w-full");
    expect(actionRow).toHaveClass("max-w-full");
    expect(actionRow).toHaveClass("justify-start");
    expect(actionRow).toHaveClass("lg:justify-end");
  });

  it("names the category in words on the queue card", () => {
    renderQueue(items);
    expect(screen.getByText("Electronics & Tech")).toBeInTheDocument();
    expect(screen.queryByText("electronics")).not.toBeInTheDocument();
  });

  it("says the post is published, with a link to the live post", async () => {
    renderQueue(items);
    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Publish$/i }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent('Published "Used iPhone 15"');
    expect(within(status).getByRole("link", { name: "View live post" })).toHaveAttribute(
      "href",
      "/listing/listing-1"
    );
  });

  it("in an unclaimed item's panel, offers the claim and keeps the decisions off", async () => {
    render(
      <QueueClaimsProvider claims={{}} mustClaim canFree={false}>
        <ModerationQueueClient items={[{ ...items[0], foundation: undefined }]} />
      </QueueClaimsProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /review/i }));
    const panel = within(screen.getByRole("dialog"));
    for (const name of [/^Approve$/, /^Reject$/, /wrong category/i])
      expect(panel.getByRole("button", { name, hidden: true })).toBeDisabled();
    fireEvent.click(panel.getByRole("button", { name: "Claim this post", hidden: true }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith("/api/admin/queue", expect.anything())
    );
    expect(sentBody(0)).toEqual({ action: "claim_post", itemId: "listing-1" });
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  describe("review panel after a decision", () => {
    function openPanel() {
      renderQueue(items);
      fireEvent.click(screen.getAllByRole("button", { name: /review/i })[0]);
      const panel = screen.getByText("preview:Used iPhone 15").closest('[role="dialog"]');
      expect(panel).not.toBeNull();
      return within(panel as HTMLElement);
    }

    async function expectPanelGone() {
      await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
      expect(screen.queryByText(/^preview:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Item undefined/)).not.toBeInTheDocument();
      expect(screen.queryByText(/before making a decision/)).not.toBeInTheDocument();
    }

    it("closes the panel after approve", async () => {
      const panel = openPanel();
      fireEvent.click(panel.getByRole("button", { name: /^Approve$/, hidden: true }));
      fireEvent.click(screen.getByRole("button", { name: /^Publish$/i }));
      await expectPanelGone();
    });

    it("closes the panel after reject", async () => {
      const panel = openPanel();
      fireEvent.click(panel.getByRole("button", { name: /^Reject$/, hidden: true }));
      fireEvent.change(screen.getByLabelText(/rejection reason/i), {
        target: { value: "Missing details" },
      });
      fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));
      await expectPanelGone();
    });

    it("closes the panel after wrong category", async () => {
      const panel = openPanel();
      fireEvent.click(panel.getByRole("button", { name: /wrong category/i, hidden: true }));
      fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));
      await expectPanelGone();
    });
  });
});
