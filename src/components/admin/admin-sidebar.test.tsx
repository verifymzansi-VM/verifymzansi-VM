import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { navFor } from "@/lib/admin/nav";
import { AdminGroupTabs } from "./admin-group-tabs";
import { AdminMobileNav, AdminSidebar } from "./admin-sidebar";

const { pathname } = vi.hoisted(() => ({ pathname: { current: "/admin" } }));

vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

describe("AdminSidebar", () => {
  beforeEach(() => {
    pathname.current = "/admin";
  });

  it("shows the registry's pages for the role, with waiting counts", () => {
    render(<AdminSidebar sections={navFor("moderator")} counts={{ reports: 12, kyc: 0 }} />);

    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/admin");
    expect(screen.getByRole("link", { name: "Reports, 12 waiting" })).toBeInTheDocument();
    // No badge for an empty queue.
    expect(screen.getByRole("link", { name: "Verify accounts" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Decisions/ })).not.toBeInTheDocument();
  });

  it("marks only the most specific page as current", () => {
    pathname.current = "/admin/verification/evidence";
    render(<AdminSidebar sections={navFor("admin", { kyc_evidence_desk: true })} counts={{}} />);

    expect(screen.getByRole("link", { name: "Evidence desk" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Verify accounts" })).not.toHaveAttribute(
      "aria-current"
    );
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("collapses to icons with accessible names", () => {
    render(<AdminSidebar sections={navFor("governance_controller")} counts={{ appeals: 2 }} />);

    fireEvent.click(screen.getByRole("button", { name: "Collapse menu" }));

    expect(screen.getByRole("button", { name: "Expand menu" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.getByRole("link", { name: "Decisions, 2 waiting" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Data requests" })).toBeInTheDocument();
  });

  it("says a count is unavailable instead of leaving it out like an empty one", () => {
    render(
      <AdminSidebar
        sections={navFor("governance_controller")}
        counts={{ appeals: null, reports: 0 }}
      />
    );

    expect(screen.getByRole("link", { name: "Decisions, count unavailable" })).toHaveAttribute(
      "title",
      "Count unavailable"
    );
    expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse menu" }));
    expect(screen.getByRole("link", { name: "Decisions, count unavailable" })).toBeInTheDocument();
  });

  it("shows overdue data requests and role changes, and calls overdue ones overdue", () => {
    render(
      <AdminSidebar
        sections={navFor("admin")}
        counts={{ dsar_overdue: 1, role_changes: 2, appeals: 3 }}
      />
    );

    expect(screen.getByRole("link", { name: "Data requests, 1 overdue" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Staff roles, 2 waiting" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Decisions, 3 waiting" })).toBeInTheDocument();
  });

  it("adds up a menu item's tabs, and shows a dash when one could not be read", () => {
    const sections = navFor("governance_controller");
    const { rerender } = render(
      <AdminSidebar sections={sections} counts={{ decisions: 2, appeals: 3 }} />
    );
    expect(screen.getByRole("link", { name: "Decisions, 5 waiting" })).toHaveTextContent("5");

    rerender(<AdminSidebar sections={sections} counts={{ decisions: 2, appeals: null }} />);
    const decisions = screen.getByRole("link", {
      name: "Decisions, at least 2 waiting, some counts unavailable",
    });
    expect(decisions).toHaveTextContent(/^Decisions–$/);
    expect(decisions).not.toHaveTextContent("0");
  });

  it("marks the menu item whose tab is open", () => {
    pathname.current = "/admin/governance/appeals/abc";
    render(<AdminSidebar sections={navFor("admin")} counts={{}} />);
    const menu = screen.getByRole("navigation", { name: "Admin" });
    expect(menu.querySelectorAll("[aria-current]")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Decisions" })).toHaveAttribute("aria-current", "true");
  });
});

describe("AdminGroupTabs", () => {
  const tabs = () => within(screen.getByRole("navigation", { name: /tabs$/ })).getAllByRole("link");

  it("shows the open menu item's tabs with their own counts", () => {
    pathname.current = "/admin/governance/appeals";
    render(
      <AdminGroupTabs
        sections={navFor("governance_controller")}
        counts={{ decisions: null, appeals: 3 }}
      />
    );
    expect(screen.getByRole("navigation", { name: "Decisions tabs" })).toBeInTheDocument();
    expect(tabs().map((tab) => tab.getAttribute("href"))).toEqual([
      "/admin/governance/escalations",
      "/admin/governance/appeals",
      "/admin/governance/enforcement",
      "/admin/governance/oversight",
    ]);
    expect(screen.getByRole("link", { name: "Escalations, count unavailable" })).toHaveTextContent(
      "–"
    );
    expect(screen.getByRole("link", { name: "Appeals, 3 waiting" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("leaves out the tabs a role may not open", () => {
    pathname.current = "/admin/audit-log";
    render(<AdminGroupTabs sections={navFor("governance_controller")} counts={{}} />);
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Audit log", "Operations health"]);
  });

  it.each([
    ["a page of its own", "/admin/dsar", "admin"],
    ["Home", "/admin", "admin"],
    ["a page this role may not open", "/admin/payments", "moderator"],
  ] as const)("shows nothing on %s", (_, path, role) => {
    pathname.current = path;
    render(<AdminGroupTabs sections={navFor(role)} counts={{}} />);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});

describe("AdminMobileNav", () => {
  beforeEach(() => {
    pathname.current = "/admin";
  });

  it("says how much is waiting and opens the same menu", () => {
    render(<AdminMobileNav sections={navFor("moderator")} counts={{ reports: 2, content: 1 }} />);

    fireEvent.click(screen.getByRole("button", { name: "Open admin menu, 3 items waiting" }));

    expect(screen.getByRole("link", { name: "Reports, 2 waiting" })).toBeInTheDocument();
  });

  it("says when some counts are missing from the total", () => {
    const { rerender } = render(
      <AdminMobileNav sections={navFor("moderator")} counts={{ reports: 1, content: null }} />
    );
    expect(
      screen.getByRole("button", {
        name: "Open admin menu, 1 item waiting, some counts unavailable",
      })
    ).toBeInTheDocument();

    rerender(<AdminMobileNav sections={navFor("moderator")} counts={{ content: null }} />);
    expect(
      screen.getByRole("button", { name: "Open admin menu, some counts unavailable" })
    ).toBeInTheDocument();
  });

  it("closes after a choice, even of the page already open", () => {
    render(<AdminMobileNav sections={navFor("moderator")} counts={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open admin menu" }));

    fireEvent.click(screen.getByRole("link", { name: "Home" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
