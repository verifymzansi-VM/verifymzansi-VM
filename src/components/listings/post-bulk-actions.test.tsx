import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PostBulkProvider, PostSelectBox } from "./post-bulk-actions";
import { runPostBulkAction } from "@/lib/posting/post-bulk-client";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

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
        <PostSelectBox id={uuid(1)} revision={3} title="Red bike" />
        <PostSelectBox id={uuid(2)} revision={4} title="Blue chair" />
        <PostSelectBox id={uuid(3)} revision={undefined} title="No revision" />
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
});
