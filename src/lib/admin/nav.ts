import { hasCapability, type Capability } from "@/lib/auth/roles";
import type { StaffRole } from "@/types/enums";
import { nativeCapabilityFor } from "@/lib/auth/native-capabilities";

/**
 * The admin navigation registry: every admin page, the capability its page
 * guard requires, and where it sits in the menu. Pages that belong together
 * share one menu item (`group`) and are its tabs; each keeps its own address
 * and its own guard, so grouping never opens a page to anyone. A page is
 * listed exactly when the viewer's role holds its capability, and
 * `nav.test.ts` checks each entry against the page's own `requireStaff`
 * call, so a link is never shown to someone the page would turn away, and
 * no page a role can use is left out of its menu (Member invitations while
 * public sign-up is open excepted).
 */

export type NavIcon =
  | "home"
  | "shield"
  | "eye"
  | "clock"
  | "flag"
  | "inbox"
  | "shopping"
  | "building"
  | "palm"
  | "alert"
  | "scale"
  | "gavel"
  | "file"
  | "users"
  | "activity"
  | "scroll"
  | "landmark"
  | "handshake"
  | "receipt"
  | "user-plus"
  | "gift"
  | "toggle"
  | "search"
  | "key"
  | "chart"
  | "tools";

/** Keys of `staff_nav_counts()` shown as badges. */
export type NavBadge =
  | "reports"
  | "kyc"
  | "business_kyc"
  | "content"
  | "support"
  | "decisions"
  | "appeals"
  | "dsar_overdue"
  | "role_changes"
  | "refunds";

type NavSectionId = "overview" | "work" | "cases" | "people" | "platform";
type NavGroupId = "live-posts" | "decisions" | "money" | "system" | "tools";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  section: NavSectionId;
  /** The menu item this page is a tab of; without one it is its own item. */
  group?: NavGroupId;
  /** The page guard's capability; null means any active staff member. */
  capability: Capability | null;
  /** Canonical SQL capability for the foundation backend, when its name differs. */
  nativeCapability?: string;
  badge?: NavBadge;
  /** Shown only while this feature flag is on. */
  flag?: "kyc_evidence_desk";
  /** The page's guard asks for the admin role as well as the capability. */
  adminOnly?: boolean;
  /** Of no use, so not shown, while anyone may sign up. The page still opens. */
  hiddenWhileSignupOpen?: boolean;
}

const NAV_SECTIONS: ReadonlyArray<{ id: NavSectionId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "work", label: "Daily work" },
  { id: "cases", label: "Cases" },
  { id: "people", label: "People" },
  { id: "platform", label: "Platform" },
];

const NAV_GROUPS: Record<NavGroupId, { label: string; icon: NavIcon }> = {
  "live-posts": { label: "Live posts", icon: "shopping" },
  decisions: { label: "Decisions", icon: "gavel" },
  money: { label: "Money", icon: "receipt" },
  system: { label: "System", icon: "activity" },
  tools: { label: "Tools", icon: "tools" },
};

/** In menu order; a group sits where its first page is, its tabs in this order. */
export const ADMIN_NAV: readonly NavItem[] = [
  { href: "/admin", label: "Home", icon: "home", section: "overview", capability: null },
  // Totals, graphs and popular posts, sales included: admins only.
  {
    href: "/admin/growth",
    label: "Growth",
    icon: "chart",
    section: "overview",
    capability: "payments:view",
    adminOnly: true,
  },

  // Queue work: moderators claim; governors and admins can act and reassign.
  {
    href: "/admin/verification",
    label: "Verify accounts",
    icon: "shield",
    section: "work",
    capability: "queue:view",
    nativeCapability: "case:claim",
    badge: "kyc",
  },
  {
    href: "/admin/verification/evidence",
    label: "Evidence desk",
    icon: "eye",
    section: "work",
    capability: "queue:view",
    nativeCapability: "evidence:view",
    flag: "kyc_evidence_desk",
  },
  {
    href: "/admin/business-verification",
    label: "Verify businesses",
    icon: "building",
    section: "work",
    capability: "queue:view",
    nativeCapability: "case:claim",
    badge: "business_kyc",
  },
  {
    href: "/admin/moderation",
    // Short enough to fit beside its count badge in the sidebar.
    label: "Posts to review",
    icon: "clock",
    section: "work",
    capability: "queue:view",
    nativeCapability: "queue:claim",
    badge: "content",
  },
  {
    href: "/admin/reports",
    label: "Reports",
    icon: "flag",
    section: "work",
    capability: "queue:view",
    nativeCapability: "report:resolve",
    badge: "reports",
  },
  {
    href: "/admin/support",
    label: "Support inbox",
    icon: "inbox",
    section: "work",
    capability: null,
    nativeCapability: "queue:view",
    badge: "support",
  },
  {
    href: "/admin/mzansi-market",
    label: "Mzansi Market",
    icon: "shopping",
    section: "work",
    group: "live-posts",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },
  {
    href: "/admin/businesses",
    label: "Mzansi Business",
    icon: "building",
    section: "work",
    group: "live-posts",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },
  {
    href: "/admin/tourism-events",
    label: "Tourism & Events",
    icon: "palm",
    section: "work",
    group: "live-posts",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },

  {
    href: "/admin/governance/escalations",
    label: "Escalations",
    icon: "gavel",
    section: "cases",
    group: "decisions",
    capability: "decision:approve",
    badge: "decisions",
  },
  {
    href: "/admin/governance/appeals",
    label: "Appeals",
    icon: "scale",
    section: "cases",
    group: "decisions",
    capability: "appeal:decide",
    badge: "appeals",
  },
  {
    href: "/admin/governance/enforcement",
    label: "Restrictions",
    icon: "alert",
    section: "cases",
    group: "decisions",
    capability: "enforcement:execute",
  },
  {
    href: "/admin/governance/oversight",
    label: "Oversight",
    icon: "eye",
    section: "cases",
    group: "decisions",
    capability: "oversight:view",
  },
  {
    href: "/admin/dsar",
    label: "Data requests",
    icon: "file",
    section: "cases",
    capability: "dsar:manage",
    badge: "dsar_overdue",
  },
  {
    href: "/admin/authority-requests",
    label: "Authority requests",
    icon: "landmark",
    section: "cases",
    capability: "identity:disclose",
  },

  // Accounts: one account by exact email or account number (owner decision O5).
  {
    href: "/admin/accounts",
    label: "Accounts",
    icon: "search",
    section: "people",
    capability: "enforcement:execute",
  },
  {
    href: "/admin/governance/roles",
    label: "Staff roles",
    icon: "users",
    section: "people",
    capability: "role:review",
    badge: "role_changes",
  },
  // Member invitations: one normal member account each, never staff access
  // (staff are made on Staff roles, administrators by the database owner).
  {
    href: "/admin/member-invitations",
    label: "Member invitations",
    icon: "user-plus",
    section: "people",
    capability: "member:invite",
    hiddenWhileSignupOpen: true,
  },

  {
    href: "/admin/payments",
    label: "Payments & refunds",
    icon: "receipt",
    section: "platform",
    group: "money",
    capability: "payments:view",
    badge: "refunds",
  },
  // Multi-listing packages: owner, slots, team, purchases and problems (plan B4).
  {
    href: "/admin/packages",
    label: "Packages",
    icon: "shopping",
    section: "platform",
    group: "money",
    capability: "payments:view",
  },
  // House slots: who holds them, how many and until when (read only).
  {
    href: "/admin/house-slots",
    label: "House slots",
    icon: "key",
    section: "platform",
    group: "money",
    capability: "free_credit:view",
  },
  {
    href: "/admin/audit-log",
    label: "Audit log",
    icon: "scroll",
    section: "platform",
    group: "system",
    capability: "audit:view",
  },
  {
    href: "/admin/operations",
    label: "Operations health",
    icon: "activity",
    section: "platform",
    group: "system",
    capability: "audit:view",
  },
  {
    href: "/admin/feature-flags",
    label: "Feature flags",
    icon: "toggle",
    section: "platform",
    group: "system",
    capability: "feature_flag:toggle",
  },
  {
    href: "/admin/organisations",
    label: "Organisations",
    icon: "landmark",
    section: "platform",
    group: "tools",
    capability: "organisations:manage",
    nativeCapability: "organisation:manage",
  },
  {
    href: "/admin/partners",
    label: "Partners & commission",
    icon: "handshake",
    section: "platform",
    group: "tools",
    capability: "partners:manage",
    nativeCapability: "partner:manage",
  },
  // Free credits: free posts an admin gives an ID-verified member.
  {
    href: "/admin/free-credits",
    label: "Free credits",
    icon: "gift",
    section: "platform",
    group: "tools",
    capability: "free_credit:view",
  },
  // Posts whose posters said we may share them on our social media, and where
  // staff posted them on our accounts.
  {
    href: "/admin/social-sharing",
    label: "Social sharing",
    icon: "eye",
    section: "platform",
    group: "tools",
    capability: "social:share",
  },
];

/** What each role's home page is called. In the menu it is always "Home". */
export const HOME_TITLES: Record<StaffRole, string> = {
  moderator: "My shift",
  governance_controller: "My decisions",
  admin: "Platform",
};

/** One menu item: a page of its own, or a group with the pages as its tabs. */
export interface NavEntry {
  /** Its first page this person may open. */
  href: string;
  label: string;
  icon: NavIcon;
  pages: NavItem[];
}

export interface NavSectionView {
  id: NavSectionId;
  label: string;
  items: NavEntry[];
}

interface NavFlags {
  kyc_evidence_desk?: boolean;
  /** Anyone may sign up. Unknown counts as not open. */
  signup_open?: boolean;
}

function canSeeNavItem(role: StaffRole, item: NavItem, native: Set<string> | null): boolean {
  if (item.adminOnly && role !== "admin") return false;
  if (native) {
    const capability =
      item.nativeCapability ?? (item.capability ? nativeCapabilityFor(item.capability) : null);
    return capability === null || native.has(capability);
  }
  // The pure role → capability map; this module is also used in the browser.
  return (
    item.capability === null ||
    hasCapability({ app_metadata: { role }, is_anonymous: false }, item.capability)
  );
}

/** Pages of one group become one menu item. A lone page is listed as itself. */
function entriesOf(pages: NavItem[]): NavEntry[] {
  const seen = new Set<NavGroupId>();
  return pages.flatMap((page) => {
    if (page.group && seen.has(page.group)) return [];
    if (page.group) seen.add(page.group);
    const tabs = page.group ? pages.filter(({ group }) => group === page.group) : [page];
    const { label, icon } = page.group && tabs.length > 1 ? NAV_GROUPS[page.group] : page;
    return [{ href: page.href, label, icon, pages: tabs }];
  });
}

/** The menu for a role: the pages its capabilities open, grouped and ordered. */
export function navFor(
  role: StaffRole,
  flags: NavFlags = {},
  assignedNativeCapabilities?: readonly string[]
): NavSectionView[] {
  const native = assignedNativeCapabilities ? new Set(assignedNativeCapabilities) : null;
  const visible = ADMIN_NAV.filter(
    (item) =>
      canSeeNavItem(role, item, native) &&
      (!item.flag || flags[item.flag] === true) &&
      !(item.hiddenWhileSignupOpen && flags.signup_open)
  );
  return NAV_SECTIONS.map(({ id, label }) => ({
    id,
    label,
    items: entriesOf(visible.filter((item) => item.section === id)),
  })).filter((section) => section.items.length > 0);
}

/** Every page a menu leads to, tabs included. */
export function navPages(sections: readonly NavSectionView[]): NavItem[] {
  return sections.flatMap((section) => section.items.flatMap((entry) => entry.pages));
}

/** What waits on these pages. `unread`: a figure could not be read, so the
 * count is only what is known and must not be shown as the total. */
export function waitingIn(
  pages: readonly NavItem[],
  counts: Partial<Record<NavBadge, number | null>>
): { count: number; unread: boolean } {
  const figures = pages.map((page) => (page.badge ? counts[page.badge] : undefined));
  return {
    count: figures.reduce<number>((sum, figure) => sum + (figure ?? 0), 0),
    unread: figures.includes(null),
  };
}

/** The registry entry for a path: the longest matching href. */
export function navItemForPath(pathname: string): NavItem | undefined {
  return [...ADMIN_NAV]
    .sort((a, b) => b.href.length - a.href.length)
    .find(
      (item) =>
        pathname === item.href || (item.href !== "/admin" && pathname.startsWith(`${item.href}/`))
    );
}

/** The menu item of this person that holds the page at a path. */
export function navEntryForPath(
  sections: readonly NavSectionView[],
  pathname: string
): NavEntry | undefined {
  const href = navItemForPath(pathname)?.href;
  return sections
    .flatMap((section) => section.items)
    .find((entry) => entry.pages.some((page) => page.href === href));
}
