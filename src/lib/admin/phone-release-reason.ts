/**
 * The reason a staff member gives for releasing a blocked phone number, as
 * the database counts it (20261205185608_staff_governance_accounts_alerts_retention.sql,
 * internal.propose_phone_number_release): 10 to 500 characters on one line,
 * at least 10 of them visible. Spaces and invisible characters (no-break and
 * zero-width spaces, joiners, the byte order mark) do not count. Characters
 * are counted as the database does (one per code point, so an emoji is one).
 * Safe in client components.
 */
export const RELEASE_REASON = { min: 10, max: 500 } as const;

/** The characters internal.propose_phone_number_release does not count. */
const NOT_COUNTED =
  /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u180e\u2000-\u200f\u2028\u2029\u202f\u205f\u2060-\u2064\u3000\ufeff]/gu;

/** How many characters of `text` count as visible. */
export function releaseReasonVisibleLength(text: string): number {
  return [...text.replace(NOT_COUNTED, "")].length;
}

/** Whether a (trimmed) reason meets the database's rule. */
export function releaseReasonValid(text: string): boolean {
  const reason = text.trim();
  return (
    releaseReasonVisibleLength(reason) >= RELEASE_REASON.min &&
    [...reason].length <= RELEASE_REASON.max &&
    !/[\r\n]/.test(reason)
  );
}
