import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";
import AdminAuditLogPage from "./page";

const { readRestoredStaffAudit, redirectMock } = vi.hoisted(() => ({
  readRestoredStaffAudit: vi.fn(),
  redirectMock: vi.fn(),
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const api = { rpc: vi.fn() };

vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api, user: { id: ACTOR } })),
}));
vi.mock("@/lib/foundation/restored-staff-audit", () => ({ readRestoredStaffAudit }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: "audit:log-1",
  action: "dsar_completed",
  actor_id: ACTOR,
  actor_name: "Admin User",
  target_type: "case",
  target_id: null,
  occurred_at: "2026-03-17T10:00:00.000Z",
  reason: null,
  ...overrides,
});

describe("AdminAuditLogPage", () => {
  beforeEach(() => {
    staffGuard.reset();
    vi.clearAllMocks();
    readRestoredStaffAudit.mockResolvedValue({ total: 0, items: [] });
  });

  it("needs audit:view", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(staffGuard.requireStaff).toHaveBeenCalledWith("audit:view");
  });

  it("offers the target types in words and explains the action codes", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({ type: "organisation" }) }));
    const type = screen.getByLabelText("Target type");
    expect(type).toHaveValue("organisation");
    expect(within(type).getByRole("option", { name: "Verification case" })).toHaveValue("case");
    expect(screen.getByLabelText("Action starts with")).toHaveAccessibleDescription(
      /searched by their code/
    );
  });

  it("keeps a target type from an older link that is not in the list", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({ type: "old_type" }) }));
    expect(screen.getByLabelText("Target type")).toHaveValue("old_type");
  });

  it("shows entries with the actor's name, and system events without crashing", async () => {
    readRestoredStaffAudit.mockResolvedValue({
      total: 2,
      items: [
        entry(),
        entry({ id: "audit:log-2", action: "expire_due_items", actor_id: null, actor_name: null }),
      ],
    });

    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText("Dsar completed")).toBeInTheDocument();
    expect(screen.getByText(/Admin User/)).toBeInTheDocument();
    expect(screen.getByText(/System/)).toBeInTheDocument();
  });

  it("names the post or account an entry is about, linked to its other entries", async () => {
    const target = "22222222-2222-4222-8222-222222222222";
    readRestoredStaffAudit.mockResolvedValue({
      total: 1,
      items: [
        entry({
          action: "post_approved",
          target_type: "post",
          target_id: target,
          target_label: "Blue bicycle",
        }),
      ],
    });
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Post approved")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Blue bicycle" })).toHaveAttribute(
      "href",
      `/admin/audit-log?target=${target}`
    );
    expect(screen.queryByText(/target_id/)).not.toBeInTheDocument();
  });

  it("names target types in words, names an unnamed case, and groups repeated views", async () => {
    const caseId = "33333333-3333-4333-8333-333333333333";
    readRestoredStaffAudit.mockResolvedValue({
      total: 4,
      items: [1, 2, 3].map((n) =>
        entry({ id: `audit:view-${n}`, action: "evidence_read", target_id: caseId })
      ),
    });
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getAllByText("Verification case").length).toBeGreaterThan(0);
    expect(screen.queryByText("case")).not.toBeInTheDocument();
    // The closed group shows its subject once; the individual records are inside it.
    expect(
      screen
        .getAllByRole("link", { name: "Verification case 33333333" })
        .filter((link) => !link.closest("details"))
    ).toHaveLength(1);
    expect(screen.getByText("3 entries")).toBeInTheDocument();
  });

  const view = (n: number, overrides: Record<string, unknown> = {}) =>
    entry({
      id: `evidence_access:${n}`,
      action: "evidence_read",
      target_id: "33333333-3333-4333-8333-333333333333",
      reason: "routine_review",
      occurred_at: new Date(Date.parse("2026-03-17T10:00:00Z") - n * 1000).toISOString(),
      ...overrides,
    });

  it("opens a group to every record it covers, with everything a line shows", async () => {
    readRestoredStaffAudit.mockResolvedValue({
      total: 14,
      items: [
        ...Array.from({ length: 13 }, (_, n) => view(n)),
        view(13, { action: "payment_refunded_approved", target_type: "payment" }),
      ],
    });
    const { container } = render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText("13 entries")).toBeInTheDocument();
    expect(
      screen.getByText("First 17 Mar 2026, 11:59:48 · last 17 Mar 2026, 12:00:00")
    ).toBeInTheDocument();
    expect(screen.getByText(/14 entries on this page, shown in 2 lines/)).toBeInTheDocument();

    const details = container.querySelectorAll("details");
    expect(details).toHaveLength(1);
    expect(details[0]).not.toHaveAttribute("open");
    expect(details[0].querySelector("summary")).toHaveTextContent(
      "Show all 13 entries: ID evidence opened, Verification case 33333333"
    );
    details[0].open = true;
    const records = within(details[0]).getAllByRole("listitem");
    expect(records).toHaveLength(13);
    records.forEach((record, n) => {
      expect(record).toHaveTextContent("ID evidence opened");
      expect(record).toHaveTextContent("Verification case");
      expect(record).toHaveTextContent("Admin User");
      expect(record).toHaveTextContent("ago");
      expect(record).toHaveTextContent("Reason: routine_review");
      expect(record).toHaveTextContent(n ? `11:59:${60 - n}` : "12:00:00");
      expect(
        within(record).getByRole("link", { name: "Verification case 33333333" })
      ).toHaveAttribute("href", "/admin/audit-log?target=33333333-3333-4333-8333-333333333333");
    });
    expect(screen.getByText("Payment refunded approved").closest("details")).toBeNull();
  });

  it("does not call a count complete when the group touches the edge of the page", async () => {
    readRestoredStaffAudit.mockResolvedValue({
      total: 120,
      items: Array.from({ length: 50 }, (_, n) => view(n)),
    });
    const { container } = render(
      await AdminAuditLogPage({ searchParams: Promise.resolve({ page: "2" }) })
    );
    expect(screen.getByText("50 entries on this page")).toBeInTheDocument();
    expect(screen.getByText(/There may be more of these on another page/)).toBeVisible();
    expect(screen.getByText(/First on this page 17 Mar/)).toBeInTheDocument();
    expect(container.querySelector("summary")).toHaveTextContent(
      "Show the 50 entries on this page"
    );
    expect(screen.getByText(/About 120 entries · Page 2 of 3/)).toBeInTheDocument();
  });

  it("says nothing about grouping when no line is grouped", async () => {
    readRestoredStaffAudit.mockResolvedValue({ total: 1, items: [view(0)] });
    const { container } = render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText(/on this page/)).not.toBeInTheDocument();
    expect(container.querySelector("details")).toBeNull();
  });

  it("pages through every entry, keeping the filters", async () => {
    readRestoredStaffAudit.mockResolvedValue({
      total: 120,
      items: Array.from({ length: 50 }, (_, i) => entry({ id: `audit:l${i}` })),
    });

    render(
      await AdminAuditLogPage({ searchParams: Promise.resolve({ action: "dsar_", page: "2" }) })
    );

    expect(readRestoredStaffAudit).toHaveBeenCalledWith(api, ACTOR, { page: 2, action: "dsar_" });
    expect(screen.getByText(/120 entries · Page 2 of 3/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Older entries" })).toHaveAttribute(
      "href",
      "/admin/audit-log?action=dsar_&page=3"
    );
    expect(screen.getByRole("link", { name: "Newer entries" })).toHaveAttribute(
      "href",
      "/admin/audit-log?action=dsar_"
    );
  });

  it("says when a filter matches nothing, and how to clear it", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({ type: "case" }) }));
    expect(screen.getByText(/No audit entries match these filters/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clear the filters" })).toHaveAttribute(
      "href",
      "/admin/audit-log"
    );
  });

  it("explains an ID filter it could not use instead of sending it", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({ actor: "not-an-id" }) }));
    expect(screen.getByRole("alert")).toHaveTextContent("Staff / actor ID must be a full ID");
    expect(readRestoredStaffAudit).toHaveBeenCalledWith(api, ACTOR, { page: 1 });
  });

  it("shows an error, not an empty log, when the read fails", async () => {
    readRestoredStaffAudit.mockRejectedValue(new Error("timeout"));
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No audit entries recorded yet.")).not.toBeInTheDocument();
  });

  it("shows the empty state when nothing has been recorded", async () => {
    render(await AdminAuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("No audit entries recorded yet.")).toBeInTheDocument();
  });
});
