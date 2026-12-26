import type { User } from "@supabase/supabase-js";
import { normalizeUserRole } from "@/lib/account/compat";
import type { StaffRole } from "@/types/enums";

type MaybeUser = Pick<User, "app_metadata" | "is_anonymous"> | null | undefined;

/* ── Capability Model ──────────────────────────────────────
   Each back-office action is a named capability.
   Roles are mapped to the capabilities they are allowed to exercise.
   All authorization checks go through `hasCapability()`.

   Role hierarchy (each level includes all lower capabilities):
     1. Admin          — full platform access (super-role)
     2. Governance Ctrl — decisions, oversight, appeals, enforcement
     3. Moderator       — queues, cases, verification
   ────────────────────────────────────────────────────────── */

export type Capability =
  | "posting:bypass_limits"
  // Moderator operations
  | "queue:view"
  | "queue:claim"
  | "case:view"
  | "case:recommend"
  | "case:escalate"
  | "case:add_note"
  // Governance controller decisions
  | "decision:approve"
  | "decision:reject"
  | "decision:override"
  | "decision:reopen"
  | "appeal:review"
  | "appeal:decide"
  | "enforcement:execute"
  | "role:assign"
  | "role:revoke"
  /** Review role-change proposals (approve moderator grants, propose moderator removal). */
  | "role:review"
  | "oversight:view"
  // Cross-role
  | "audit:view"
  | "feature_flag:toggle"
  | "dsar:manage"
  /** Open a kept identity record for an authority request (database capability
   * identity:disclose: governors and admins, authenticator code from the last
   * 15 minutes). */
  | "identity:disclose"
  // Commercial model
  | "organisations:manage"
  | "partners:manage"
  | "payments:view"
  | "payments:refund"
  // Platform: lets one person create a normal member account (never staff).
  | "member:invite"
  /** Free credits (database capabilities free_credit:view and, with an
   * authenticator code from the last 15 minutes, free_credit:give): admins. */
  | "free_credit:view"
  | "free_credit:give"
  /** Where members' ID checks go (database capability
   * identity_check:configure: admins, authenticator code from the last 15
   * minutes). */
  | "identity_check:configure"
  /** Posting routes (database capabilities posting_route:configure: admins,
   * posting_route:review: every staff role, posting_route:decide: governors and
   * admins; configure and decide need an authenticator code from the last 15
   * minutes). */
  | "posting_route:configure"
  | "posting_route:review"
  | "posting_route:decide"
  /** Posts whose posters said we may share them on our social media
   * (database capability social:share: admins). */
  | "social:share";

/** The website's copy of the staff powers. `facts.test.ts` checks every name
 * the database knows (through `nativeCapabilityFor`) against the database's
 * private.staff_capabilities (facts.json); the rest are website-only names
 * listed there. */
export const ROLE_CAPABILITIES: Record<StaffRole, ReadonlySet<Capability>> = {
  /* 3rd — Moderator: queue & case operations */
  moderator: new Set<Capability>([
    "posting:bypass_limits",
    "queue:view",
    "queue:claim",
    "case:view",
    "case:recommend",
    "case:escalate",
    "case:add_note",
    "posting_route:review",
  ]),
  /* 2nd — Governance Controller: decisions, oversight, appeals, enforcement */
  governance_controller: new Set<Capability>([
    "posting:bypass_limits",
    "queue:view",
    "queue:claim",
    "case:view",
    "case:add_note",
    "decision:approve",
    "decision:reject",
    "decision:override",
    "decision:reopen",
    "appeal:review",
    "appeal:decide",
    "enforcement:execute",
    "role:review",
    "oversight:view",
    "audit:view",
    "dsar:manage",
    "identity:disclose",
    "posting_route:review",
    "posting_route:decide",
  ]),
  /* 1st — Admin: super-role — ALL platform capabilities */
  admin: new Set<Capability>([
    "posting:bypass_limits",
    // Moderator operations
    "queue:view",
    "queue:claim",
    "case:view",
    "case:recommend",
    "case:escalate",
    "case:add_note",
    // Governance controller decisions
    "decision:approve",
    "decision:reject",
    "decision:override",
    "decision:reopen",
    "appeal:review",
    "appeal:decide",
    "enforcement:execute",
    "oversight:view",
    "dsar:manage",
    "identity:disclose",
    "posting_route:review",
    "posting_route:decide",
    // Admin-exclusive: role management
    "role:assign",
    "role:revoke",
    "role:review",
    // Admin-exclusive: tools
    "audit:view",
    "feature_flag:toggle",
    // Commercial model. Refunds and chargebacks are admin-only.
    "organisations:manage",
    "partners:manage",
    "payments:view",
    "payments:refund",
    // Admin-exclusive: member invitations (database capability member:invite).
    "member:invite",
    // Admin-exclusive: free credits for recruited businesses.
    "free_credit:view",
    "free_credit:give",
    // Admin-exclusive: where members' ID checks go (manual or Didit).
    "identity_check:configure",
    // Admin-exclusive: the posting route settings.
    "posting_route:configure",
    // Admin-exclusive: posts we may share on our social media.
    "social:share",
  ]),
};

/* ── Role Extraction ──────────────────────────────────────── */

function readRole(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") {
    return null;
  }

  const role = (metadata as Record<string, unknown>).role;
  if (typeof role !== "string") {
    return null;
  }

  const normalized = role.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Extract the role string from a Supabase user's `app_metadata`.
 * Returns `null` for anonymous, missing, or invalid roles.
 */
export function getRoleFromUser(user: MaybeUser): string | null {
  if (!user || user.is_anonymous) {
    return null;
  }

  const rawRole = readRole(user.app_metadata);
  return normalizeUserRole(rawRole) ?? rawRole;
}

/** Check whether the given user has the `admin` role. */
export function isAdmin(user: MaybeUser): boolean {
  return getRoleFromUser(user) === "admin";
}

/** Check whether the given user has the `governance_controller` role. */
export function isGovernanceController(user: MaybeUser): boolean {
  return getRoleFromUser(user) === "governance_controller";
}

/** Check whether the user holds any staff role (moderator, governance_controller, or admin). */
export function isStaff(user: MaybeUser): boolean {
  const role = getRoleFromUser(user);
  return role === "admin" || role === "moderator" || role === "governance_controller";
}

/**
 * @deprecated Use `isStaff()` or capability checks instead.
 * Kept for backward compatibility during migration.
 */
export function isModeratorOrAdmin(user: MaybeUser): boolean {
  return isStaff(user);
}

/** Narrow a role string to a staff role union type, or null. */
export function asStaffRole(role: string | null): StaffRole | null {
  if (role === "admin" || role === "moderator" || role === "governance_controller") return role;
  return null;
}

/**
 * Check whether a user has a specific capability.
 * This is the primary authorization check for the back-office.
 */
export function hasCapability(user: MaybeUser, capability: Capability): boolean {
  const role = getRoleFromUser(user);
  const staffRole = asStaffRole(role);
  if (!staffRole) return false;
  return ROLE_CAPABILITIES[staffRole].has(capability);
}

/**
 * Check whether a user has ALL of the listed capabilities.
 */
export function hasAllCapabilities(user: MaybeUser, capabilities: readonly Capability[]): boolean {
  return capabilities.every((cap) => hasCapability(user, cap));
}

/**
 * Check whether a user has ANY of the listed capabilities.
 */
export function hasAnyCapability(user: MaybeUser, capabilities: readonly Capability[]): boolean {
  return capabilities.some((cap) => hasCapability(user, cap));
}

/**
 * Verify that the user's role is included in `allowedRoles`.
 * @param user - The Supabase user (or null/undefined).
 * @param allowedRoles - A readonly list of permitted role strings.
 * @returns `true` if the user holds one of the allowed roles.
 */
export function requireRole(user: MaybeUser, allowedRoles: ReadonlyArray<string>): boolean {
  const role = getRoleFromUser(user);
  if (!role) {
    return false;
  }

  return allowedRoles.some((r) => r.toLowerCase() === role);
}
