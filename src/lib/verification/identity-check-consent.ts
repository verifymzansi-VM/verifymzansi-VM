/**
 * The member's consent to the automatic ID check (owner decision L, 20 Nov
 * 2026): the consent step says VerifyMzansi asks Didit, our independent
 * verification partner, to check the member's ID and face, and that, where
 * needed, VerifyMzansi staff also compare the selfie with the ID photo (v2,
 * 30 Nov 2026: on "Didit, staff have the final say" and when a member asks a
 * person to look again), and links Didit's two notices. Safe in client
 * components.
 *
 * The version names the consent words below. The database names the same
 * words (internal.identity_check_consent_version()); change both together
 * whenever the words change.
 */
export const IDENTITY_CHECK_CONSENT_VERSION = "identity-check-consent-v2";

/**
 * The member's consent before staff compare their selfie with their ID photo
 * (the staff route; launch checklist item 92, owner decision Q22 of 28 Nov
 * 2026): the same separate, recorded consent as the automatic check, given on
 * the ID step before the ID photo is sent. The database names the same words
 * (internal.identity_review_consent_version()); change both together whenever
 * the words change.
 */
export const IDENTITY_REVIEW_CONSENT_VERSION = "identity-review-consent-v1";

/** The answer (and its code) when the ID photo or phone link comes without
 * that consent. */
export const IDENTITY_REVIEW_CONSENT_CODE = "identity_review_consent_required";
export const IDENTITY_REVIEW_CONSENT_MESSAGE =
  "Tick the box to agree that our staff compare your selfie with your ID photo, then try again.";

/** Didit's notices for people it verifies (docs.didit.me, white label,
 * "Compliance responsibilities"). */
export const DIDIT_PRIVACY_NOTICE_URL = "https://didit.me/terms/verification-privacy-notice";
export const DIDIT_END_USER_TERMS_URL = "https://didit.me/terms/identity-verification";
