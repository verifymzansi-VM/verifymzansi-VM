import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";

const { readRestoredGovernancePage, mockRedirect, mockNotFound } = vi.hoisted(() => ({
  readRestoredGovernancePage: vi.fn(),
  mockRedirect: vi.fn(),
  mockNotFound: vi.fn(),
}));

vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);

vi.mock("@/lib/foundation/governance-server", () => ({ readRestoredGovernancePage }));

vi.mock("@/lib/auth/roles", () => ({
  hasCapability: vi.fn(() => true),
  isAdmin: vi.fn(() => true),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  unstable_rethrow: vi.fn(),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({
    title,
    description,
    children,
  }: {
    title: string;
    description?: string;
    children?: React.ReactNode;
  }) => (
    <header>
      <h1>{title}</h1>
      {description ? <p>{description}</p> : null}
      {children}
    </header>
  ),
}));

vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  CardHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CardTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  CardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal();
  const actualIcons =
    actual && typeof actual === "object" ? (actual as Record<string, unknown>) : {};
  return {
    ...actualIcons,
    FileText: () => <span>FileText</span>,
    Loader2: () => <span>Loader2</span>,
    MessageSquare: () => <span>MessageSquare</span>,
    Clock: () => <span>Clock</span>,
    User: () => <span>User</span>,
    UserCog: () => <span>UserCog</span>,
    ShieldAlert: () => <span>ShieldAlert</span>,
    Shield: () => <span>Shield</span>,
    UserPlus: () => <span>UserPlus</span>,
    UserMinus: () => <span>UserMinus</span>,
  };
});

import DecisionDetailPage from "@/app/admin/governance/escalations/[id]/page";
import GovernanceEscalationsPage from "@/app/admin/governance/escalations/page";

describe("governance page regressions", () => {
  beforeEach(() => {
    staffGuard.reset();
    vi.clearAllMocks();
  });

  it("renders escalation detail and its event timeline", async () => {
    readRestoredGovernancePage.mockResolvedValue([
      {
        id: "decision-1",
        action_category: "account_ban",
        status: "approved",
        case_type: "report",
        case_id: "report-77",
        recommender_id: "moderator-123456",
        correlation_id: "corr-123456",
        created_at: "2026-03-26T09:00:00.000Z",
        recommendation: "ban",
        approval_rationale: "Repeated fraud reports",
        approver_id: "governance-123456",
        decided_at: "2026-03-26T11:00:00.000Z",
        payload_version: 1,
        execution_status: null,
        timeline: [
          {
            id: "evt-1",
            event_type: "approve",
            detail: {
              actor_id: "governance-123456",
              action: "restrict_account",
              reason: "Checked the reports",
            },
            created_at: "2026-03-26T09:05:00.000Z",
          },
        ],
      },
    ]);

    render(await DecisionDetailPage({ params: Promise.resolve({ id: "decision-1" }) }));

    expect(screen.getByRole("heading", { name: "Decision: Ban the account" })).toBeDefined();
    expect(screen.getByText("Report: report-77")).toBeDefined();
    expect(screen.getByText(/Repeated fraud reports/i)).toBeDefined();
    // The timeline is in words: no codes and no raw data.
    expect(screen.getByText("By governan…")).toBeDefined();
    expect(screen.getByText("Action: Restrict the account")).toBeDefined();
    expect(screen.getByText("Reason: Checked the reports")).toBeDefined();
    expect(document.body.textContent).not.toMatch(/actor_id|restrict_account|account_ban/);
    expect(readRestoredGovernancePage).toHaveBeenCalledWith(1, "decision-1");
  });

  it("says when only the first 50 escalations are listed", async () => {
    const decision = (n: number) => ({
      id: `decision-${n}`,
      action_category: "restrict_account",
      status: "pending_approval",
      case_type: "kyc",
      case_id: `case-${n}`,
      created_at: "2026-03-26T09:00:00.000Z",
    });
    readRestoredGovernancePage.mockResolvedValue(Array.from({ length: 50 }, (_, n) => decision(n)));
    const { unmount } = render(await GovernanceEscalationsPage());
    expect(screen.getByText(/Only the first 50 are listed/)).toBeDefined();
    expect(screen.getByText("50+ pending")).toBeDefined();
    unmount();

    readRestoredGovernancePage.mockResolvedValue([decision(1)]);
    render(await GovernanceEscalationsPage());
    expect(screen.queryByText(/Only the first 50/)).toBeNull();
    expect(screen.getByText("Restrict the account · ID check")).toBeDefined();
  });

  it("keeps the heading when the escalations cannot be loaded", async () => {
    readRestoredGovernancePage.mockRejectedValue(new Error("down"));
    render(await GovernanceEscalationsPage());
    expect(screen.getByRole("heading", { name: "Escalations" })).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
  });
});
