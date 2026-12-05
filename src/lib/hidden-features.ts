/**
 * Switches for features that are hidden because what they show is not built
 * (owner's frontend rule 2; each one is listed in FRONTEND-CHANGES.md).
 *
 * The switches that hid built features were removed once they were on in
 * production and every build (the owner's decision of 22 November 2026: hide
 * nothing while the site is pre-launch). One stays off because what it shows
 * is not built (the review of launch checklist item 71): SHOW_PACKAGE_TEAMS.
 * Changing a switch is a frontend change that needs the owner's approval.
 *
 * Typed as `boolean`, not as the literal, so the code on both sides of each
 * switch still type-checks and a switch can be turned on without other edits.
 */

/**
 * "You + 1 person (you + 4 from 50 slots)" on the Multi-listing page.
 * Off: package teams are not built yet (checklist item 15; roadmap P4c), so a
 * package has one person.
 */
export const SHOW_PACKAGE_TEAMS: boolean = false;
