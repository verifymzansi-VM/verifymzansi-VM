import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_NAV,
  navEntryForPath,
  navFor,
  navItemForPath,
  navPages,
  waitingIn,
  type NavSectionView,
} from "./nav";
import type { StaffRole } from "@/types/enums";

const APP_DIR = path.join(process.cwd(), "src", "app");

function pageSource(href: string): string {
  const file = path.join(APP_DIR, ...href.split("/").filter(Boolean), "page.tsx");
  return fs.readFileSync(file, "utf8");
}

/** The capability the page's guard asks for: null for any staff member. */
function guardCapability(href: string): string | null | undefined {
  let source = pageSource(href);
  if (source.includes("AreaAdminPage(")) {
    source = fs.readFileSync(path.join(APP_DIR, "admin", "_lib", "area-admin-page.tsx"), "utf8");
  }
  const match = source.match(/requireStaff\(\s*(?:"([^"]+)")?/);
  if (!match) return undefined;
  return match[1] ?? null;
}

/** Every admin page file, as a route path. */
function adminPages(dir = path.join(APP_DIR, "admin"), route = "/admin"): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "page.tsx") found.push(route);
    if (entry.isDirectory() && !entry.name.startsWith("_")) {
      found.push(...adminPages(path.join(dir, entry.name), `${route}/${entry.name}`));
    }
  }
  return found;
}

/**
 * Pages reached from another page rather than the menu. Each is covered by
 * its parent entry's capability, checked below.
 */
const SUB_PAGES: Record<string, string> = {
  "/admin/authority-requests/[id]": "/admin/authority-requests",
  "/admin/authority-requests/[id]/sheet": "/admin/authority-requests",
  "/admin/business-verification/[id]": "/admin/business-verification",
  "/admin/dsar/new": "/admin/dsar",
  "/admin/moderation/preview/[id]": "/admin/moderation",
  "/admin/governance/appeals/[id]": "/admin/governance/appeals",
  "/admin/governance/escalations/[id]": "/admin/governance/escalations",
  "/admin/organisations/[id]": "/admin/organisations",
  "/admin/payments/invoices/[number]": "/admin/payments",
};

const hrefsOf = (sections: NavSectionView[]) => navPages(sections).map((page) => page.href);

describe("admin navigation registry", () => {
  it.each(ADMIN_NAV.map((item) => [item.href, item.capability] as const))(
    "%s asks for the same capability as the menu (%s)",
    (href, capability) => {
      expect(guardCapability(href)).toBe(capability);
    }
  );

  it("lists every admin page, or names the menu entry that leads to it", () => {
    const registered = new Set(ADMIN_NAV.map((item) => item.href));
    const unlisted = adminPages().filter(
      (route) => !registered.has(route) && !(route in SUB_PAGES)
    );
    expect(unlisted).toEqual([]);
  });

  it.each(Object.entries(SUB_PAGES).filter(([route]) => route !== "/admin/tourism-events"))(
    "%s is guarded like %s",
    (route, parent) => {
      const parentItem = ADMIN_NAV.find((item) => item.href === parent);
      expect(parentItem).toBeDefined();
      expect(guardCapability(route)).toBe(parentItem!.capability);
    }
  );

  it("gives moderators queues and areas only", () => {
    const hrefs = hrefsOf(navFor("moderator"));
    expect(hrefs).toContain("/admin/reports");
    expect(hrefs).toContain("/admin/support");
    expect(hrefs).not.toContain("/admin/governance/escalations");
    expect(hrefs).not.toContain("/admin/dsar");
    expect(hrefs).not.toContain("/admin/authority-requests");
    expect(hrefs).not.toContain("/admin/operations");
  });

  it("gives governors decisions, compliance and oversight, but not payments or flags", () => {
    const hrefs = hrefsOf(navFor("governance_controller"));
    for (const href of [
      "/admin/governance/escalations",
      "/admin/dsar",
      "/admin/authority-requests",
      "/admin/governance/roles",
      "/admin/support",
    ]) {
      expect(hrefs).toContain(href);
    }
    expect(hrefs).not.toContain("/admin/feature-flags");
    expect(hrefs).not.toContain("/admin/payments");
  });

  it("gives admins every page", () => {
    const hrefs = hrefsOf(navFor("admin", { kyc_evidence_desk: true }));
    expect(hrefs.sort()).toEqual(ADMIN_NAV.map((i) => i.href).sort());
  });

  const menu = (role: StaffRole, flags = {}, capabilities?: string[]) =>
    navFor(role, flags, capabilities).map(({ label, items }) => [label, items.map((i) => i.label)]);
  const tabs = (role: StaffRole, label: string, capabilities?: string[]) =>
    navFor(role, {}, capabilities)
      .flatMap((section) => section.items)
      .find((entry) => entry.label === label)
      ?.pages.map((page) => page.label);

  it("keeps the menu short for each role", () => {
    const work = [
      "Verify accounts",
      "Verify businesses",
      "Posts to review",
      "Reports",
      "Support inbox",
      "Live posts",
    ];
    const cases = ["Decisions", "Data requests", "Authority requests"];
    expect(menu("moderator")).toEqual([
      ["Overview", ["Home"]],
      ["Daily work", work],
    ]);
    expect(menu("governance_controller")).toEqual([
      ["Overview", ["Home"]],
      ["Daily work", work],
      ["Cases", cases],
      ["People", ["Accounts", "Staff roles"]],
      ["Platform", ["System"]],
    ]);
    expect(menu("admin", { kyc_evidence_desk: true })).toEqual([
      ["Overview", ["Home", "Growth"]],
      ["Daily work", ["Verify accounts", "Evidence desk", ...work.slice(1)]],
      ["Cases", cases],
      ["People", ["Accounts", "Staff roles", "Member invitations"]],
      ["Platform", ["Money", "System", "Tools"]],
    ]);
  });

  it("puts the pages that belong together in tabs, in order", () => {
    const areas = ["Mzansi Market", "Mzansi Business", "Tourism & Events"];
    expect(tabs("moderator", "Live posts")).toEqual(areas);
    expect(tabs("admin", "Live posts")).toEqual(areas);
    for (const role of ["governance_controller", "admin"] as const)
      expect(tabs(role, "Decisions")).toEqual([
        "Escalations",
        "Appeals",
        "Restrictions",
        "Oversight",
      ]);
    expect(tabs("admin", "Money")).toEqual(["Payments & refunds", "Packages", "House slots"]);
    expect(tabs("admin", "System")).toEqual(["Audit log", "Operations health", "Feature flags"]);
    expect(tabs("admin", "Tools")).toEqual([
      "Organisations",
      "Partners & commission",
      "Free credits",
      "Social sharing",
    ]);
  });

  it("leaves out a tab the person may not open, and names a lone one after itself", () => {
    expect(tabs("governance_controller", "System")).toEqual(["Audit log", "Operations health"]);
    expect(menu("moderator", {}, ["appeal:decide"])).toEqual([
      ["Overview", ["Home"]],
      ["Cases", ["Appeals"]],
    ]);
  });

  it("opens a menu item on its first tab this person may open", () => {
    const money = navFor("admin", {}, ["free_credit:view", "payments:view"])
      .flatMap((section) => section.items)
      .find((entry) => entry.label === "Money");
    expect(money?.href).toBe("/admin/payments");
    for (const role of ["moderator", "governance_controller", "admin"] as const)
      for (const entry of navFor(role).flatMap((section) => section.items))
        expect(entry.href).toBe(entry.pages[0].href);
  });

  it("gives Growth to admins only, whatever capabilities another role is given", () => {
    expect(hrefsOf(navFor("admin"))).toContain("/admin/growth");
    for (const role of ["moderator", "governance_controller"] as const)
      expect(hrefsOf(navFor(role, {}, ["payments:view"]))).not.toContain("/admin/growth");
  });

  it("hides Member invitations only while public sign-up is open", () => {
    expect(hrefsOf(navFor("admin"))).toContain("/admin/member-invitations");
    expect(hrefsOf(navFor("admin", { signup_open: false }))).toContain("/admin/member-invitations");
    expect(hrefsOf(navFor("admin", { signup_open: true }))).not.toContain(
      "/admin/member-invitations"
    );
  });

  it("adds up a menu item's own tabs, and says when a figure is missing", () => {
    const pages = (role: StaffRole, label: string, capabilities?: string[]) =>
      navFor(role, {}, capabilities)
        .flatMap((section) => section.items)
        .find((entry) => entry.label === label)!.pages;
    const decisions = pages("admin", "Decisions");
    expect(waitingIn(decisions, { decisions: 2, appeals: 3, reports: 9 })).toEqual({
      count: 5,
      unread: false,
    });
    expect(waitingIn(decisions, { decisions: 2, appeals: null })).toEqual({
      count: 2,
      unread: true,
    });
    expect(waitingIn(decisions, { decisions: 0, appeals: 0 })).toEqual({ count: 0, unread: false });
    // A tab this person cannot open adds nothing, whatever the counts hold.
    expect(
      waitingIn(pages("moderator", "Decisions", ["appeal:decide", "account:restore"]), {
        decisions: 4,
        appeals: 1,
      })
    ).toEqual({ count: 1, unread: false });
  });

  it("shows the refunds that need staff on Money", () => {
    const money = navFor("admin")
      .flatMap((section) => section.items)
      .find((entry) => entry.label === "Money")!.pages;
    expect(waitingIn(money, { refunds: 3 })).toEqual({ count: 3, unread: false });
    expect(waitingIn(money, { refunds: null })).toEqual({ count: 0, unread: true });
    for (const role of ["moderator", "governance_controller"] as const)
      expect(navPages(navFor(role)).some((page) => page.badge === "refunds")).toBe(false);
  });

  it("gives governors Accounts but not House slots", () => {
    const hrefs = hrefsOf(navFor("governance_controller"));
    expect(hrefs).toContain("/admin/accounts");
    expect(hrefs).not.toContain("/admin/house-slots");
  });

  it("lists Operations health", () => {
    const hrefs = hrefsOf(navFor("admin", { kyc_evidence_desk: true }));
    expect(hrefs).toContain("/admin/operations");
  });

  it("uses native assignments instead of expanding the admin presentation role", () => {
    const hrefs = hrefsOf(navFor("admin", { kyc_evidence_desk: true }, []));
    expect(hrefs).toEqual(["/admin"]);
  });
  it("maps native reviewer and organisation capabilities without source role aliases", () => {
    const hrefs = hrefsOf(
      navFor("moderator", { kyc_evidence_desk: true }, [
        "audit:view",
        "organisation:manage",
        "partner:manage",
        "evidence:view",
      ])
    );
    expect(hrefs).toContain("/admin/audit-log");
    expect(hrefs).toContain("/admin/organisations");
    expect(hrefs).toContain("/admin/partners");
    expect(hrefs).toContain("/admin/verification/evidence");
    expect(hrefs).not.toContain("/admin/verification");
    expect(hrefs).not.toContain("/admin/moderation");
  });

  it("hides the evidence desk while its flag is off", () => {
    const hrefs = hrefsOf(navFor("admin"));
    expect(hrefs).not.toContain("/admin/verification/evidence");
  });

  it("shows native payment access without enabling unrelated pages", () => {
    const hrefs = hrefsOf(navFor("admin", {}, ["payments:view"]));
    expect(hrefs).toEqual(["/admin", "/admin/growth", "/admin/payments", "/admin/packages"]);
  });

  it("finds the menu item that holds a page, only when this person has it", () => {
    const admin = navFor("admin");
    expect(navEntryForPath(admin, "/admin/governance/appeals/abc")?.label).toBe("Decisions");
    expect(navEntryForPath(admin, "/admin/payments/invoices/VM-1")?.label).toBe("Money");
    expect(navEntryForPath(admin, "/admin/dsar/new")?.label).toBe("Data requests");
    expect(navEntryForPath(navFor("moderator"), "/admin/payments")).toBeUndefined();
  });

  it("finds the most specific entry for a path", () => {
    expect(navItemForPath("/admin/verification/evidence")?.label).toBe("Evidence desk");
    expect(navItemForPath("/admin/governance/appeals/abc")?.href).toBe("/admin/governance/appeals");
    expect(navItemForPath("/admin")?.href).toBe("/admin");
    expect(navItemForPath("/admin/reportsx")).toBeUndefined();
  });
});
