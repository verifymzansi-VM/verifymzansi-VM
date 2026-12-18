import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  FINGERPRINT_FILE,
  compareFingerprints,
  fingerprintFoundation,
  listUpdates,
  policyInvariantProblems,
  POLICY_INVARIANTS,
  productionRecordProblems,
  replayFoundation,
} from "./lib/foundation-replay.mjs";

const recorded = JSON.parse(readFileSync(FINGERPRINT_FILE, "utf8"));

// The committed production record (fingerprint.json productionCheck) is checked
// against the repository only by CI job foundation-replay
// (`pnpm db:foundation:replay`), on pull requests and main. These tests check
// the rules on made-up records.
test("the production record check finds every way the record can be wrong", async () => {
  const updates = ["20260101000000_a.sql", "20260102000000_b.sql", "20260103000000_c.sql"];
  // Every category production's capture is compared in (schema_grants is not).
  const categories = [
    "column_grants",
    "columns",
    "constraints",
    "event_triggers",
    "function_bodies",
    "function_grants",
    "function_metadata",
    "indexes",
    "policies",
    "row_level_security",
    "triggers",
  ];
  const atB = Object.fromEntries(categories.map((category) => [category, `${category}-at-b`]));
  const replays = [];
  const replay = async (through) => {
    replays.push(through);
    return {
      db: {
        query: async () => ({
          rows: categories.map((category) => ({ category, items: 1, fingerprint: atB[category] })),
        }),
        close: async () => {},
      },
    };
  };
  const record = (productionCheck, recordedCategories = {}) => ({
    productionCheck,
    categories: recordedCategories,
  });
  const good = {
    matchedThroughUpdate: updates[1],
    pendingApplication: [updates[2]],
    matchedFingerprints: atB,
  };
  assert.deepEqual(await productionRecordProblems(record(good), updates, { replay }), []);
  assert.deepEqual(replays, [updates[1]]);

  // A record missing a category (or naming an unknown one) fails.
  const { triggers: _dropped, ...missingOne } = atB;
  const missing = await productionRecordProblems(
    record({ ...good, matchedFingerprints: missingOne }),
    updates,
    { replay }
  );
  assert.match(missing.join("\n"), /matchedFingerprints must hold exactly .*triggers/);
  const extra = await productionRecordProblems(
    record({ ...good, matchedFingerprints: { ...atB, schema_grants: "x" } }),
    updates,
    { replay }
  );
  assert.match(extra.join("\n"), /matchedFingerprints must hold exactly/);

  const replaysBefore = replays.length;
  const unknown = await productionRecordProblems(
    record({ ...good, matchedThroughUpdate: "20291231000000_missing.sql" }),
    updates,
    { replay }
  );
  assert.match(unknown.join("\n"), /not an update in the repository/);
  assert.equal(replays.length, replaysBefore, "no replay for an unknown update");

  const wrongPending = await productionRecordProblems(
    record({ ...good, pendingApplication: [] }),
    updates,
    { replay }
  );
  assert.match(wrongPending.join("\n"), /exactly the updates after/);

  const wrongCapture = await productionRecordProblems(
    record({ ...good, matchedFingerprints: { ...atB, indexes: "edited" } }),
    updates,
    { replay }
  );
  assert.match(
    wrongCapture.join("\n"),
    /indexes: the replay through .* production was captured as edited/
  );
  assert.doesNotMatch(wrongCapture.join("\n"), /columns:/);

  // Nothing pending: the recorded fingerprint must be the production capture.
  const allApplied = { ...good, matchedThroughUpdate: updates[1], pendingApplication: [] };
  const recordedElsewhere = await productionRecordProblems(
    record(allApplied, {
      ...Object.fromEntries(
        categories.map((category) => [category, { fingerprint: atB[category] }])
      ),
      indexes: { fingerprint: "x" },
    }),
    updates.slice(0, 2),
    { replay }
  );
  assert.deepEqual(recordedElsewhere, [
    "indexes: nothing is pending, so the recorded fingerprint must equal the production capture",
  ]);
});

test("a replay cannot stop at an update that does not exist", async () => {
  await assert.rejects(
    replayFoundation({ through: "29991231235959_missing_update.sql" }),
    /Unknown update/
  );
});

test(
  "an edited function body without a new fingerprint fails the gate",
  { timeout: 120000 },
  async () => {
    const replay = await replayFoundation({
      extraSql: [
        "create or replace function internal.acceptance_signup_guard(p_event jsonb) returns jsonb language sql stable security invoker set search_path=pg_catalog as $$ select '{}'::jsonb $$;",
      ],
    });
    try {
      const categories = await fingerprintFoundation(replay.db);
      const differences = compareFingerprints(recorded, { updates: replay.updates, categories });
      assert.ok(differences.some((difference) => difference.startsWith("function_bodies:")));
      assert.ok(!differences.some((difference) => difference.startsWith("indexes:")));
    } finally {
      await replay.db.close();
    }
  }
);

test("a new update without a recorded fingerprint fails the gate", () => {
  const updates = [...listUpdates(), "29991231235959_unrecorded_change.sql"];
  const differences = compareFingerprints(recorded, { updates, categories: recorded.categories });
  assert.ok(differences.some((difference) => difference.startsWith("updates:")));
  assert.ok(differences.some((difference) => difference.startsWith("last update:")));
});

test("each access-policy invariant fails when the replayed schema breaks it", async () => {
  const { db } = await replayFoundation({
    extraSql: [
      // The schema guards against both of the first two (event trigger
      // require_table_rls, default privileges), so switch the guards off here.
      `alter event trigger require_table_rls disable;
       create table private.invariant_probe_no_rls (id int);
       alter table private.invariant_probe_no_rls disable row level security;
       create function api.invariant_probe_definer() returns int language sql
         security definer set search_path = pg_catalog as 'select 1';
       revoke execute on function api.invariant_probe_definer() from public;
       create function internal.invariant_probe_public() returns int language sql
         set search_path = pg_catalog as 'select 1';
       grant execute on function internal.invariant_probe_public() to public;
       create function internal.invariant_probe_no_path() returns int language sql as 'select 1';
       revoke execute on function internal.invariant_probe_no_path() from public;
       -- Executable by authenticated, but no api function reaches it.
       create function internal.invariant_probe_unreached() returns int language sql
         set search_path = pg_catalog as 'select 1';
       revoke execute on function internal.invariant_probe_unreached() from public;
       grant execute on function internal.invariant_probe_unreached() to authenticated;
       -- Reached by an api wrapper, then through an invoker helper: allowed.
       create function internal.invariant_probe_inner() returns int language sql
         set search_path = pg_catalog as 'select 1';
       create function internal.invariant_probe_outer() returns int language sql
         set search_path = pg_catalog as 'select internal.invariant_probe_inner()';
       create function api.invariant_probe_wrapper() returns int language sql
         set search_path = pg_catalog as 'select internal.invariant_probe_outer()';
       revoke execute on function internal.invariant_probe_inner(), internal.invariant_probe_outer(),
         api.invariant_probe_wrapper() from public;
       grant execute on function internal.invariant_probe_inner(), internal.invariant_probe_outer()
         to authenticated;
       -- A listed exception that is no longer flagged.
       revoke execute on function internal.can_receive_owner_topic(text) from authenticated;
       -- Reintroducing a removed grant must fail the replay.
       grant execute on function internal.price_draft_actor() to authenticated;
       create function private.invariant_probe_fn() returns int language sql
         set search_path = pg_catalog as 'select 1';
       revoke execute on function private.invariant_probe_fn() from public;`,
    ],
  });
  try {
    const problems = await policyInvariantProblems(db);
    const byId = Object.fromEntries(problems.map((problem) => [problem.id, problem.items]));
    assert.deepEqual(Object.keys(byId).sort(), POLICY_INVARIANTS.map((item) => item.id).sort());
    assert.deepEqual(byId["rls-on-every-table"], ["private.invariant_probe_no_rls"]);
    assert.deepEqual(byId["no-security-definer-in-api"], ["api.invariant_probe_definer()"]);
    assert.deepEqual(byId["no-public-execute"], ["internal.invariant_probe_public()"]);
    assert.deepEqual(byId["fixed-search-path"], ["internal.invariant_probe_no_path()"]);
    assert.deepEqual(byId["internal-execute-only-behind-api"], [
      "internal.can_receive_owner_topic(p_topic text) (listed exception no longer needed; remove it)",
      "internal.invariant_probe_public()",
      "internal.invariant_probe_unreached()",
      "internal.price_draft_actor()",
    ]);
    assert.deepEqual(byId["no-functions-in-private"], ["private.invariant_probe_fn()"]);
  } finally {
    await db.close();
  }
});
