/**
 * Actions only a signed-in member can do. Each is counted per account; the
 * address, which many members on one mobile network share, has the wider
 * `<action>:address` ceiling. The numbers are in workers/rate-limiter.ts.
 */
const MEMBER_ACTIONS: ReadonlySet<string> = new Set([
  "profile:update",
  "profile:avatar",
  "profile:avatar:read",
  "business-verification:preview",
  "business-verification:cipc",
  "business-verification:renew",
  "business-verification:seen",
  "business-verification:settings",
  "business-verification:message",
  "business-verification:read",
  "business-verification:withdraw",
  "verification-summary:read",
  "account:posting-terms",
  "account:social-share",
  "billing:checkout",
  "reports:create",
  "media:upload",
  "inbox:read",
  "inbox:update",
  "posts:action",
  "organisation:read",
  "organisation:apply",
  "organisation:manage",
  "organisation:invite",
  "partner:code",
  "listing_create",
  "listing_update",
  "business_create",
  "post_templates",
  "promotion:create",
  "profile:read",
  "drafts:sync",
  "dsar:submit",
  "appeals:submit",
]);

export function isMemberAction(action: string) {
  return MEMBER_ACTIONS.has(action);
}

/** The action to check for the request's address, before the sign-in is known. */
export function addressLimitAction(action: string) {
  return MEMBER_ACTIONS.has(action) ? `${action}:address` : action;
}
