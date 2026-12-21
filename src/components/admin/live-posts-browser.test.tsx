import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/utils/csrf-client", () => ({
  withCsrfHeaders: (headers: Record<string, string>) => headers,
}));

import { LivePostsBrowser } from "./live-posts-browser";

const post = {
  id: "11111111-1111-4111-8111-111111111111",
  href: "/listing/11111111-1111-4111-8111-111111111111",
  title: "Blue couch",
  ownerName: "Z. Khumalo",
  mine: false,
  publishedAt: "2026-12-20T08:00:00+00:00",
  revision: 4,
  openReports: 2,
};
const mine = {
  ...post,
  id: "22222222-2222-4222-8222-222222222222",
  title: "My lamp",
  mine: true,
  openReports: 0,
};
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const body = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async (_url, init) =>
    JSON.parse(init.body).action === "list"
      ? json({ total: 2, page: 1, pages: 1, posts: [post, mine] })
      : json({ takenDown: true })
  );
});

describe("LivePostsBrowser", () => {
  it("lists the area's posts and searches them", async () => {
    render(<LivePostsBrowser area="MZANSI_MARKET" canTakeDown />);
    expect(await screen.findByRole("link", { name: /Blue couch/ })).toHaveAttribute(
      "href",
      post.href
    );
    expect(screen.getByText("2 open reports")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " khumalo " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(body(1)).toEqual({
      action: "list",
      area: "MZANSI_MARKET",
      query: "khumalo",
      page: 1,
    });
  });

  it("offers Take down only to senior staff and never on their own post", async () => {
    const { unmount } = render(<LivePostsBrowser area="MZANSI_MARKET" canTakeDown />);
    await screen.findByText("Your post");
    expect(screen.getAllByRole("button", { name: /^Take down/ })).toHaveLength(1);
    unmount();
    render(<LivePostsBrowser area="MZANSI_MARKET" canTakeDown={false} />);
    await screen.findByText("Your post");
    expect(screen.queryByRole("button", { name: /^Take down/ })).not.toBeInTheDocument();
  });

  it("needs a reason, then takes the version shown down and reloads", async () => {
    render(<LivePostsBrowser area="MZANSI_MARKET" canTakeDown />);
    fireEvent.click(await screen.findByRole("button", { name: "Take down Blue couch" }));
    expect(screen.getByText(/cannot put it back yourself/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take down" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at least 10 characters");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText(/Reason/), {
      target: { value: "Prohibited item for sale" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Take down" }));
    expect(await screen.findByRole("status")).toHaveTextContent('Taken down "Blue couch"');
    expect(body(1)).toEqual({
      action: "take_down",
      postId: post.id,
      revision: 4,
      reason: "Prohibited item for sale",
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows why the list could not be read", async () => {
    fetchMock.mockResolvedValue(json({ error: "Search again before continuing." }, 503));
    render(<LivePostsBrowser area="MZANSI_MARKET" canTakeDown />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Search again");
  });
});
