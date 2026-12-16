import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PostBulkProvider, PostSelectBox } from "./post-bulk-actions";
import { runPostBulkAction, runPostBulkDelete } from "@/lib/posting/post-bulk-client";
import { CONFIRM_ARM_MS } from "./delete-post-button";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const live = {
  actions: ["pause", "mark_sold"] as const,
  area: "MZANSI_MARKET" as const,
  contentType: "listing" as const,
};
const ended = { ...live, actions: ["reactivate"] as const };

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

afterEach(() => vi.unstubAllGlobals());

describe("runPostBulkAction", () => {
  it("sends at most 50 posts per request and answers every post", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          results: Array.from({ length: 50 }, (_, i) => ({
            id: uuid(i),
            ok: true,
            status: "paused",
          })),
        }),
      })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Too many requests" }) });
    vi.stubGlobal("fetch", fetchMock);
    const posts = Array.from({ length: 51 }, (_, i) => ({ id: uuid(i), revision: 1 }));
    const results = await runPostBulkAction("pause", posts);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).posts).toHaveLength(50);
    expect(results).toHaveLength(51);
    expect(results[50]).toEqual({ id: uuid(50), ok: false, message: "Too many requests" });
  });
});

describe("runPostBulkDelete", () => {
  it("LIM-APP-post-bulk-delete: deletes at most 20 posts, one request each", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    const posts = Array.from({ length: 21 }, (_, i) => ({
      id: uuid(i),
      revision: 1,
      area: "MZANSI_MARKET" as const,
      contentType: "listing" as const,
    }));
    await runPostBulkDelete(posts);
    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(fetchMock.mock.calls.every(([url]) => url === "/api/content/delete")).toBe(true);
  });
});

describe("PostBulkProvider", () => {
  it("shows the bar for ticked posts and each post's answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            { id: uuid(1), ok: true, status: "sold" },
            { id: uuid(2), ok: false, message: "Hidden while our team reviews it." },
          ],
        }),
      })
    );
    render(
      <PostBulkProvider>
        <PostSelectBox id={uuid(1)} revision={3} title="Red bike" {...live} />
        <PostSelectBox id={uuid(2)} revision={4} title="Blue chair" {...live} />
        <PostSelectBox id={uuid(3)} revision={undefined} title="No revision" {...live} />
      </PostBulkProvider>
    );
    expect(screen.queryByRole("region", { name: "Selected posts" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Select No revision" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Red bike" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Blue chair" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark sold" }));
    const items = await screen.findAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Red bike: done",
      "Blue chair: Hidden while our team reviews it.",
    ]);
    expect(refresh).toHaveBeenCalled();
  });

  it("offers only the actions that apply to the ticked posts and stays on screen", () => {
    render(
      <PostBulkProvider>
        <PostSelectBox id={uuid(1)} revision={3} title="Red bike" {...live} />
        <PostSelectBox id={uuid(2)} revision={4} title="Old lamp" {...ended} />
      </PostBulkProvider>
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Red bike" }));
    const bar = screen.getByRole("region", { name: "Selected posts" });
    expect(bar.className).toContain("fixed");
    expect(bar.className).toContain("bottom-3");
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reactivate/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Send for review/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Old lamp" }));
    expect(screen.getByRole("button", { name: "Reactivate (1 of 2)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause (1 of 2)" })).toBeInTheDocument();
  });

  it("sends an action only for the ticked posts it applies to", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [{ id: uuid(2), ok: true, status: "live" }] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <PostBulkProvider>
        <PostSelectBox id={uuid(1)} revision={3} title="Red bike" {...live} />
        <PostSelectBox id={uuid(2)} revision={4} title="Old lamp" {...ended} />
      </PostBulkProvider>
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Red bike" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Old lamp" }));
    fireEvent.click(screen.getByRole("button", { name: "Reactivate (1 of 2)" }));
    await screen.findByText("Old lamp");
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.posts).toEqual([{ id: uuid(2), expectedRevision: 4 }]);
  });

  it("deletes the ticked posts only after the same confirmation as one delete", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <PostBulkProvider>
        <PostSelectBox id={uuid(1)} revision={3} title="Red bike" {...live} />
        <PostSelectBox id={uuid(2)} revision={4} title="Old lamp" {...ended} />
      </PostBulkProvider>
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Red bike" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Old lamp" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText(/Delete these 2 posts\? This can't be undone\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep them" })).toHaveFocus();
    const confirm = screen.getByRole("button", { name: "Yes, delete" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(CONFIRM_ARM_MS);
    });
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await screen.findByText("Old lamp");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/content/delete");
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({
      itemId: uuid(2),
      area: "MZANSI_MARKET",
      contentType: "listing",
      expectedRevision: 4,
    });
    vi.useRealTimers();
  });
});
