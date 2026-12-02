import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ queue: vi.fn(), notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-staff", () => ({
  requireStaff: async () => ({ user: { id: "staff-1" }, role: "moderator" }),
}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: async () => ({ user: { id: "staff-1" }, api: {} }),
}));
vi.mock("@/lib/foundation/staff-moderation-queue", () => ({ readStaffModerationQueue: m.queue }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    m.notFound();
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: m.redirect,
}));
vi.mock("./visitor-preview", () => ({
  visitorPreview: (item: { title: string }) => <h1>{item.title}</h1>,
}));

import ModerationVisitorPreviewPage, { metadata } from "./page";

const params = Promise.resolve({ id: "post-1" });
const item = { id: "post-1", title: "Blue bicycle", contentType: "listing" };

beforeEach(() => vi.clearAllMocks());

describe("staff visitor preview (finding 271)", () => {
  it("is never indexed", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("shows a post the caller holds", async () => {
    m.queue.mockResolvedValue({
      allItems: [{ ...item, foundation: { expectedRevision: 1 } }],
    });
    render(await ModerationVisitorPreviewPage({ params }));
    expect(screen.getByRole("heading", { name: "Blue bicycle" })).toBeInTheDocument();
  });

  it("refuses a post without the caller's own claim", async () => {
    m.queue.mockResolvedValue({ allItems: [item] });
    await expect(ModerationVisitorPreviewPage({ params })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(m.notFound).toHaveBeenCalled();
  });
});
