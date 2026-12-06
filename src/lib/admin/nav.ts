import { hasCapability, type Capability } from "@/lib/auth/roles";
import type { StaffRole } from "@/types/enums";
import { nativeCapabilityFor } from "@/lib/auth/native-capabilities";
import { SHOW_STAFF_OPERATIONS } from "@/lib/hidden-features";

/**
 * The admin navigation registry: every admin page, the capability its page
 * guard requires, and where it sits in the sidebar. The sidebar shows a
 * page exactly when the viewer's role holds that capability, and
 * `nav.test.ts` checks each entry against the page's own `requireStaff`
 * call, so a link is never shown to someone the page would turn away, and
 * no page a role can use is left out of its menu.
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
  | "key";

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
  | "role_changes";

export type NavSectionId =
  | "home"
  | "queues"
  | "areas"
  | "decisions"
  | "people"
  | "money"
  | "compliance"
  | "oversight"
  | "settings";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  section: NavSectionId;
  /** The page guard's capability; null means any active staff member. */
  capability: Capability | null;
  /** Canonical SQL capability for the foundation backend, when its name differs. */
  nativeCapability?: string;
  badge?: NavBadge;
  /** Shown only while this feature flag is on. */
  flag?: "kyc_evidence_desk";
  /** False while the page is hidden until it works (src/lib/hidden-features.ts). */
  shown?: boolean;
}

const NAV_SECTION_LABELS: Record<NavSectionId, string> = {
  home: "Home",
  queues: "Queues",
  areas: "Marketplace areas",
  decisions: "Decisions",
  people: "People",
  money: "Money",
  compliance: "Compliance",
  oversight: "Oversight",
  settings: "Settings",
};

// Plan B3 (owner cuts of 1 December 2026): People and Money sections, and
// the rarely used tools in a Settings section.
const SECTION_ORDER: NavSectionId[] = [
  "home",
  "queues",
  "areas",
  "decisions",
  "people",
  "money",
  "compliance",
  "oversight",
  "settings",
];

export const ADMIN_NAV: readonly NavItem[] = [
  { href: "/admin", label: "Home", icon: "home", section: "home", capability: null },

  // Queue work: moderators claim; governors and admins can act and reassign.
  {
    href: "/admin/verification",
    label: "Verify accounts",
    icon: "shield",
    section: "queues",
    capability: "queue:view",
    nativeCapability: "case:claim",
    badge: "kyc",
  },
  {
    href: "/admin/verification/evidence",
    label: "Evidence desk",
    icon: "eye",
    section: "queues",
    capability: "queue:view",
    nativeCapability: "evidence:view",
    flag: "kyc_evidence_desk",
  },
  {
    href: "/admin/business-verification",
    label: "Verify businesses",
    icon: "building",
    section: "queues",
    capability: "queue:view",
    nativeCapability: "case:claim",
    badge: "business_kyc",
  },
  {
    href: "/admin/moderation",
    label: "Content moderation",
    icon: "clock",
    section: "queues",
    capability: "queue:view",
    nativeCapability: "queue:claim",
    badge: "content",
  },
  {
    href: "/admin/reports",
    label: "Reports",
    icon: "flag",
    section: "queues",
    capability: "queue:view",
    nativeCapability: "report:resolve",
    badge: "reports",
  },
  {
    href: "/admin/support",
    label: "Support inbox",
    icon: "inbox",
    section: "queues",
    capability: null,
    nativeCapability: "queue:view",
    badge: "support",
  },

  {
    href: "/admin/mzansi-market",
    label: "Mzansi Market",
    icon: "shopping",
    section: "areas",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },
  {
    href: "/admin/businesses",
    label: "Mzansi Business",
    icon: "building",
    section: "areas",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },
  {
    href: "/admin/tourism-events",
    label: "Tourism & Events",
    icon: "palm",
    section: "areas",
    capability: "queue:view",
    nativeCapability: "queue:claim",
  },
  // Posts whose posters said we may share them on our social media, and where
  // staff posted them on our accounts.
  {
    href: "/admin/social-sharing",
    label: "Social sharing",
    icon: "eye",
    section: "areas",
    capability: "social:share",
  },

  {
    href: "/admin/governance/escalations",
    label: "Escalations",
    icon: "gavel",
    section: "decisions",
    capability: "decision:approve",
    badge: "decisions",
  },
  {
    href: "/admin/governance/appeals",
    label: "Appeals",
    icon: "scale",
    section: "decisions",
    capability: "appeal:decide",
    badge: "appeals",
  },
  {
    href: "/admin/governance/enforcement",
    label: "Restrictions",
    icon: "alert",
    section: "decisions",
    capability: "enforcement:execute",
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

  {
    href: "/admin/payments",
    label: "Payments & refunds",
    icon: "receipt",
    section: "money",
    capability: "payments:view",
  },
  // Multi-listing packages: owner, slots, team, purchases and problems (plan B4).
  {
    href: "/admin/packages",
    label: "Packages",
    icon: "shopping",
    section: "money",
    capability: "payments:view",
  },
  // House slots: who holds them, how many and until when (read only).
  {
    href: "/admin/house-slots",
    label: "House slots",
    icon: "key",
    section: "money",
    capability: "free_credit:view",
  },

  {
    href: "/admin/dsar",
    label: "Data requests",
    icon: "file",
    section: "compliance",
    capability: "dsar:manage",
    badge: "dsar_overdue",
  },
  {
    href: "/admin/authority-requests",
    label: "Authority requests",
    icon: "landmark",
    section: "compliance",
    capability: "identity:disclose",
  },

  {
    href: "/admin/governance/oversight",
    label: "Oversight",
    icon: "eye",
    section: "oversight",
    capability: "oversight:view",
  },
  {
    href: "/admin/audit-log",
    label: "Audit log",
    icon: "scroll",
    section: "oversight",
    capability: "audit:view",
  },
  {
    href: "/admin/operations",
    shown: SHOW_STAFF_OPERATIONS,
    label: "Operations health",
    icon: "activity",
    section: "oversight",
    capability: "audit:view",
  },

  {
    href: "/admin/organisations",
    label: "Organisations",
    icon: "landmark",
    section: "settings",
    capability: "organisations:manage",
    nativeCapability: "organisation:manage",
  },
  {
    href: "/admin/partners",
    label: "Partners & commission",
    icon: "handshake",
    section: "settings",
    capability: "partners:manage",
    nativeCapability: "partner:manage",
  },
  // Free credits: free posts an admin gives an ID-verified member.
  {
    href: "/admin/free-credits",
    label: "Free credits",
    icon: "gift",
    section: "settings",
    capability: "free_credit:view",
  },

  // Member invitations: one normal member account each, never staff access
  // (staff are made on Staff roles, administrators by the database owner).
  {
    href: "/admin/member-invitations",
    label: "Member invitations",
    icon: "user-plus",
    section: "settings",
    capability: "member:invite",
  },
  {
    href: "/admin/feature-flags",
    label: "Feature flags",
    icon: "toggle",
    section: "settings",
    capability: "feature_flag:toggle",
  },
];

/** What each role's home page is called. */
export const HOME_TITLES: Record<StaffRole, string> = {
  moderator: "My shift",
  governance_controller: "Decisions",
  admin: "Platform",
};

export interface NavSectionView {
  id: NavSectionId;
  label: string;
  items: NavItem[];
}

function canSeeNavItem(role: StaffRole, item: NavItem): boolean {
  // The pure role → capability map; this module is also used in the browser.
  return (
    item.capability === null ||
    hasCapability({ app_metadata: { role }, is_anonymous: false }, item.capability)
  );
}

/** The sidebar for a role: the pages its capabilities open, grouped and ordered. */
export function navFor(
  role: StaffRole,
  flags: { kyc_evidence_desk?: boolean } = {},
  assignedNativeCapabilities?: readonly string[]
): NavSectionView[] {
  const native = assignedNativeCapabilities ? new Set(assignedNativeCapabilities) : null;
  const visible = ADMIN_NAV.filter((item) => {
    const capability =
      item.nativeCapability ?? (item.capability ? nativeCapabilityFor(item.capability) : null);
    const allowed = native
      ? capability === null || native.has(capability)
      : canSeeNavItem(role, item);
    return allowed && item.shown !== false && (!item.flag || flags[item.flag] === true);
  });
  return SECTION_ORDER.map((id) => ({
    id,
    label: NAV_SECTION_LABELS[id],
    items: visible
      .filter((item) => item.section === id)
      .map((item) => (item.href === "/admin" ? { ...item, label: HOME_TITLES[role] } : item)),
  })).filter((section) => section.items.length > 0);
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
