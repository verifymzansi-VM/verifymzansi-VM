import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_NAV, HOME_TITLES, navFor, navItemForPath } from "./nav";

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
    const hrefs = navFor("moderator").flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain("/admin/reports");
    expect(hrefs).toContain("/admin/support");
    expect(hrefs).not.toContain("/admin/governance/escalations");
    expect(hrefs).not.toContain("/admin/dsar");
    expect(hrefs).not.toContain("/admin/authority-requests");
    expect(hrefs).not.toContain("/admin/operations");
  });

  it("gives governors decisions, compliance and oversight, but not payments or flags", () => {
    const hrefs = navFor("governance_controller").flatMap((s) => s.items.map((i) => i.href));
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

  it("gives admins every page that is not hidden", () => {
    const hrefs = navFor("admin", { kyc_evidence_desk: true }).flatMap((s) =>
      s.items.map((i) => i.href)
    );
    expect(hrefs.sort()).toEqual(
      ADMIN_NAV.filter((i) => i.shown !== false)
        .map((i) => i.href)
        .sort()
    );
  });

  it("groups the admin menu into the plan's sections, rare tools under Settings", () => {
    const sections = navFor("admin", { kyc_evidence_desk: true });
    expect(sections.map((s) => s.label)).toEqual([
      "Home",
      "Queues",
      "Marketplace areas",
      "Decisions",
      "People",
      "Money",
      "Compliance",
      "Oversight",
      "Settings",
    ]);
    const hrefsOf = (label: string) =>
      sections.find((s) => s.label === label)!.items.map((i) => i.href);
    expect(hrefsOf("People")).toEqual(["/admin/accounts", "/admin/governance/roles"]);
    expect(hrefsOf("Money")).toEqual(["/admin/payments", "/admin/packages", "/admin/house-slots"]);
    expect(hrefsOf("Settings").sort()).toEqual(
      [
        "/admin/feature-flags",
        "/admin/free-credits",
        "/admin/member-invitations",
        "/admin/organisations",
        "/admin/partners",
      ].sort()
    );
  });

  it("gives governors Accounts but not House slots", () => {
    const hrefs = navFor("governance_controller").flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain("/admin/accounts");
    expect(hrefs).not.toContain("/admin/house-slots");
  });

  it("lists Operations health, which is shown (SHOW_STAFF_OPERATIONS)", () => {
    const hrefs = navFor("admin", { kyc_evidence_desk: true }).flatMap((s) =>
      s.items.map((i) => i.href)
    );
    expect(hrefs).toContain("/admin/operations");
  });

  it("uses native assignments instead of expanding the admin presentation role", () => {
    const hrefs = navFor("admin", { kyc_evidence_desk: true }, []).flatMap((section) =>
      section.items.map((item) => item.href)
    );
    expect(hrefs).toEqual(["/admin"]);
  });
  it("maps native reviewer and organisation capabilities without source role aliases", () => {
    const hrefs = navFor("moderator", { kyc_evidence_desk: true }, [
      "audit:view",
      "organisation:manage",
      "partner:manage",
      "evidence:view",
    ]).flatMap((section) => section.items.map((item) => item.href));
    expect(hrefs).toContain("/admin/audit-log");
    expect(hrefs).toContain("/admin/organisations");
    expect(hrefs).toContain("/admin/partners");
    expect(hrefs).toContain("/admin/verification/evidence");
    expect(hrefs).not.toContain("/admin/verification");
    expect(hrefs).not.toContain("/admin/moderation");
  });

  it("hides the evidence desk while its flag is off", () => {
    const hrefs = navFor("admin").flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).not.toContain("/admin/verification/evidence");
  });

  it("shows native payment access without enabling unrelated pages", () => {
    const hrefs = navFor("admin", {}, ["payments:view"]).flatMap((section) =>
      section.items.map((item) => item.href)
    );
    expect(hrefs).toEqual(["/admin", "/admin/payments", "/admin/packages"]);
  });

  it("names each role's home after its job", () => {
    expect(navFor("moderator")[0].items[0].label).toBe(HOME_TITLES.moderator);
    expect(navFor("governance_controller")[0].items[0].label).toBe("Decisions");
  });

  it("finds the most specific entry for a path", () => {
    expect(navItemForPath("/admin/verification/evidence")?.label).toBe("Evidence desk");
    expect(navItemForPath("/admin/governance/appeals/abc")?.href).toBe("/admin/governance/appeals");
    expect(navItemForPath("/admin")?.href).toBe("/admin");
    expect(navItemForPath("/admin/reportsx")).toBeUndefined();
  });
});
