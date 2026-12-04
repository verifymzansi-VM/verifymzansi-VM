#!/usr/bin/env node
// Behaviour checks for organisations, sponsored places, programme showcases
// and partners on the production (foundation) schema.
//
// Replays database/foundation (prelude, candidate.sql, every update: what
// production runs) into the throwaway, network-less Postgres 17 container of
// the SQL lint gate, then calls the production API commands as PostgREST
// would (scripts/lib/foundation-sql-checks.mjs openAreaWorld): members and
// staff are Auth rows with live sessions written as the database owner (staff
// with a verified authenticator app and an AAL2 session); everything else
// goes through the commands and the src/lib/foundation adapters.
//
// - organisations: staff-only creation, allowlisted and revision-fenced
//   updates, the public directory and detail, the logo only with permission,
//   administrator invitations stored as hashes with a masked preview and an
//   identity-bound acceptance, a consented application for the member's own
//   business, the administrator's minimal review, information requests and
//   approval, public badges only for live listed active affiliations,
//   revocation notices, the staff view, notes, the append-only audit and
//   administrator removal (scripts/lib/foundation-organisations-checks.mjs);
// - sponsored places: administrator-only, capacity under lock, the waiting
//   list, one entitlement per place, funding a live post and its badge, the
//   busy refusal, administrator and owner views, capacity changes, ending,
//   affiliation revocation, the programme-status rules, the sweep, history
//   that cannot change, and programme showcases
//   (scripts/lib/foundation-sponsorships-checks.mjs);
// - partners: staff management, attribution, commissions that follow
//   checkout, settlement and refund, and the partner's own dashboard
//   (scripts/lib/foundation-partners-checks.mjs);
// - an organisation administrator's scoped actions: deciding a request,
//   sponsoring and ending a place, revoking an affiliation
//   (scripts/lib/foundation-restored-command-checks.mjs);
// - the staff workspace's profile save, invitation revocation and showcase
//   list, for organisation:manage only
//   (scripts/lib/foundation-organisations-checks.mjs).
//
//   node --import tsx scripts/test-foundation-organisations.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import { replaySteps } from "./lib/foundation-replay.mjs";
import { createChecks, openAreaWorld } from "./lib/foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./lib/foundation-sql-lint.mjs";
import { createTrustedPostingFixture } from "./lib/foundation-trusted-posting-fixture.mjs";
import {
  testOrganisationInvoicesAndRegistrations,
  testOrganisations,
  testStaffOrganisationCommands,
} from "./lib/foundation-organisations-checks.mjs";
import { testSponsorships } from "./lib/foundation-sponsorships-checks.mjs";
import { testPartners } from "./lib/foundation-partners-checks.mjs";
import { testOrganisationActions } from "./lib/foundation-restored-command-checks.mjs";

const checks = createChecks();
const started = Date.now();
const database = await startLintDatabase({ log: (line) => console.log(line) });
let world;
try {
  const { steps, updates } = replaySteps();
  applySteps(database, steps);
  console.log(`Replayed candidate.sql and ${updates.length} updates.`);
  world = await openAreaWorld(database, checks, { createTrustedPostingFixture });
  await testOrganisations(world);
  await testSponsorships(world);
  await testPartners(world);
  await testOrganisationActions(world);
  await testOrganisationInvoicesAndRegistrations(world);
  await testStaffOrganisationCommands(world);
  console.log(
    `All ${checks.passed.length} organisation checks passed in ${Math.round((Date.now() - started) / 1000)} s.`
  );
} finally {
  world?.close();
  database.stop();
}
