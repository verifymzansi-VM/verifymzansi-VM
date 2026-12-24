#!/usr/bin/env node
// Behaviour checks for 20261224061318_more_messages_per_post.sql: a post accepts
// 1,000 messages a day instead of 100, the limits for one sender stay, and the
// recorded website request figure is the paid plan's.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. The 1,000th message itself is tested in scripts/limits-sql.test.mjs.
//
//   node --import tsx scripts/test-foundation-more-messages-per-post.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyStepsBefore, createChecks, sqlHelpers } from "./lib/foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261224061318_more_messages_per_post.sql";
const companion = (folder, suffix) =>
  readFileSync(`database/foundation/${folder}/${UPDATE.replace(/\.sql$/, suffix)}`, "utf8");
const PREFLIGHT = companion("preflight", ".check.sql");
const ROLLBACK = companion("rollback", ".down.sql");
const FINGERPRINT = readFileSync("database/foundation/fingerprint.sql", "utf8");
const FUNCTION = "internal.submit_enquiry(uuid,uuid,uuid,text,text,text,text)";

const { passed, current, check } = createChecks();
const started = Date.now();
const database = await startLintDatabase({ log: (line) => console.log(line) });
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);
  const { q, fails } = sqlHelpers(database, current);
  const requests = () =>
    q(
      "select free_quantity||'|'||period from private.cost_allowances where metric='worker_requests_day';"
    );
  const state = () => `${q(`set search_path to pg_catalog;\n${FINGERPRINT}`)}\n${requests()}`;
  const body = () => q(`select prosrc from pg_proc where oid='${FUNCTION}'::regprocedure;`);
  const preflight = () => q(PREFLIGHT).split("\n").filter(Boolean);
  const apply = () => applySteps(database, [step]);
  const rollback = () => applySteps(database, [{ label: "rollback", sql: ROLLBACK }]);
  const original = state();
  const before = body();

  await check("preflight: read only, not applied", () => {
    assert.deepEqual(preflight(), [
      "summary|messages per post: update not applied; website requests a day on record: 100000",
    ]);
    const write = database.psql(`${PREFLIGHT}\ncreate table private.vmtest_marker(id uuid);`, [
      "-1",
      "-v",
      "VERBOSITY=verbose",
    ]);
    assert.notEqual(write.status, 0);
    assert.match(write.stderr, /ERROR:\s+25006:/);
  });
  await check("a premature rollback and a drifted function are refused", () => {
    fails(ROLLBACK, "55000", /not the update's body/);
    const drift = `do $x$begin execute replace(pg_get_functiondef('${FUNCTION}'::regprocedure),'>=100','>=101'); end$x$;`;
    q(drift);
    assert.match(preflight()[1], /neither the reviewed body/);
    fails(step.sql, "55000", /not the reviewed body/);
    q(drift.replace("'>=100','>=101'", "'>=101','>=100'"));
    assert.equal(state(), original);
  });

  apply();
  const after = state();
  await check("only the number for one post changes", () => {
    assert.equal(body(), before.replace("'24 hours')>=100", "'24 hours')>=1000"));
    assert.match(body(), /'24 hours'\)>=3\s/);
    assert.match(body(), /'1 hour'\)>=10 /);
    assert.equal(requests(), "333000|day");
    assert.deepEqual(preflight(), [
      "summary|messages per post: already applied; website requests a day on record: 333000",
    ]);
  });
  await check("a figure somebody already changed is kept", () => {
    q(
      "update private.cost_allowances set free_quantity=500000 where metric='worker_requests_day';"
    );
    apply();
    assert.equal(requests(), "500000|day");
    q(
      "update private.cost_allowances set free_quantity=333000 where metric='worker_requests_day';"
    );
  });
  await check("apply -> rollback -> apply gives the same state each time", () => {
    apply();
    assert.equal(state(), after, "a repeated run changes nothing");
    rollback();
    assert.equal(state(), original);
    apply();
    assert.equal(state(), after);
  });
  const later = steps.slice(index + 1);
  if (later.length) applySteps(database, later);
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `More messages per post checks passed: ${passed.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
