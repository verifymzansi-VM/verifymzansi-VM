#!/usr/bin/env node
// Behaviour checks for 20261223173500_evidence_content_lookup_index.sql: the
// "same photo on another account" search of the identity check uses an index.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with 20,000 synthetic photo records. Shows the search reading the whole
// table before the update and only the index after it, with the same risk
// answers; that the preflight writes nothing; that conflicting indexes are
// refused; and that apply -> rollback -> apply returns the same schema.
//
//   node --import tsx scripts/test-foundation-evidence-content-index.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyStepsBefore, createChecks, sqlHelpers } from "./lib/foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261223173500_evidence_content_lookup_index.sql";
const companion = (folder, suffix) =>
  readFileSync(`database/foundation/${folder}/${UPDATE.replace(/\.sql$/, suffix)}`, "utf8");
const PREFLIGHT = companion("preflight", ".check.sql");
const ROLLBACK = companion("rollback", ".down.sql");
const FINGERPRINT = readFileSync("database/foundation/fingerprint.sql", "utf8");
const INDEX = "evidence_artifacts_content_sha256_idx";
const ROWS = 20_000;

const { passed, current, check } = createChecks();
const started = Date.now();
const database = await startLintDatabase({ log: (line) => console.log(line) });
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);
  const { q, json, fails } = sqlHelpers(database, current);
  const fingerprint = () => q(`set search_path to pg_catalog;\n${FINGERPRINT}`);
  const preflight = () => q(PREFLIGHT).split("\n").filter(Boolean);
  const apply = () => applySteps(database, [step]);
  const rollback = () => applySteps(database, [{ label: "rollback", sql: ROLLBACK }]);

  // Synthetic photo records only; the triggers and keys are not under test.
  const [owner, other] = q(
    `insert into auth.users(id,email,email_confirmed_at)
       select gen_random_uuid(),'content-'||n||'@example.invalid',now() from generate_series(1,2) n returning id;`
  ).split("\n");
  q(`set session_replication_role=replica;
    insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key,state,sha256,content_sha256,deleted_at)
      select gen_random_uuid(),'${other}','selfie','evidence/test/'||n,
        case when n%10=0 then 'deleted' else 'clean' end,
        encode(sha256(('stored'||n)::bytea),'hex'),encode(sha256(('photo'||n)::bytea),'hex'),
        case when n%10=0 then now() end
      from generate_series(1,${ROWS}) n;
    analyze private.evidence_artifacts;`);
  const photo = (n) => q(`select encode(sha256('photo${n}'::bytea),'hex');`);
  /** The function's own search, planned with its values as parameters. */
  const plan = () =>
    q(`set plan_cache_mode=force_generic_plan;
      prepare search(uuid,text,text) as select exists(select 1 from private.evidence_artifacts a
        where a.owner_id<>$1 and a.content_sha256 in($2,$3) and a.state in('clean','uploaded'));
      explain (costs off) execute search(null,null,null);`);
  const risk = (account, id, selfie) =>
    json(
      `select internal.assess_identity_upload('${account}','${"a".repeat(42)}A','${id}','${selfie}');`
    ).risk_score;
  const unknown = "e".repeat(64);
  const answers = () => [
    risk(owner, unknown, photo(1)), // another account's selfie
    risk(owner, photo(2), unknown), // another account's ID photo
    risk(owner, unknown, photo(10)), // only a deleted record has it
    risk(owner, unknown, unknown),
    risk(other, unknown, photo(1)), // the member's own photo
  ];
  const expected = [75, 75, 0, 0, 0];
  const original = fingerprint();

  await check("the plan test uses the search the function runs", () => {
    const body = q(
      "select prosrc from pg_proc where oid='internal.assess_identity_upload(uuid,text,text,text)'::regprocedure;"
    );
    assert.ok(
      body.includes(
        "a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')"
      )
    );
  });
  await check("before the update: the search reads the whole table", () => {
    assert.match(plan(), /Seq Scan on evidence_artifacts/);
    assert.deepEqual(answers(), expected);
  });
  await check("preflight: read only, summary only", () => {
    const rows = preflight();
    assert.equal(rows.length, 1, rows.join("\n"));
    assert.match(rows[0], /^summary\|evidence content index: not applied .*; table size: /);
    const write = database.psql(`${PREFLIGHT}\ncreate table private.vmtest_marker(id uuid);`, [
      "-1",
      "-v",
      "VERBOSITY=verbose",
    ]);
    assert.notEqual(write.status, 0);
    assert.match(write.stderr, /ERROR:\s+25006:/);
  });
  await check("a conflicting or invalid index is refused", () => {
    q("create index vmtest_other on private.evidence_artifacts (content_sha256);");
    assert.match(preflight()[1], /already indexed by private\.vmtest_other/);
    fails(step.sql, "55000", /already indexed by private\.vmtest_other/);
    q(
      `drop index private.vmtest_other; create index ${INDEX} on private.evidence_artifacts (content_sha256);`
    );
    assert.match(preflight()[1], /another definition/);
    fails(step.sql, "55000", /another definition/);
    fails(ROLLBACK, "55000", /another definition/);
    q(`drop index private.${INDEX};
      create index ${INDEX} on private.evidence_artifacts (content_sha256) where state in ('clean','uploaded');
      update pg_index set indisvalid=false where indexrelid='private.${INDEX}'::regclass;`);
    assert.match(preflight()[1], /is invalid/);
    fails(step.sql, "55000", /is invalid/);
    q(`drop index private.${INDEX};`);
    rollback();
    assert.equal(fingerprint(), original, "a rollback before the update changes nothing");
  });

  apply();
  const after = fingerprint();
  await check("after the update: the search uses the index, with the same answers", () => {
    const used = plan();
    assert.match(used, new RegExp(`Index.* ${INDEX}`));
    assert.match(used, /Index Cond: .*content_sha256/);
    assert.doesNotMatch(used, /Seq Scan/);
    assert.deepEqual(answers(), expected);
    const rows = preflight();
    assert.equal(rows.length, 1, rows.join("\n"));
    assert.match(rows[0], /already applied/);
  });
  await check("apply -> rollback -> apply gives the same schema each time", () => {
    apply();
    assert.equal(fingerprint(), after, "a repeated run changes nothing");
    rollback();
    assert.equal(fingerprint(), original);
    rollback();
    assert.equal(fingerprint(), original);
    apply();
    assert.equal(fingerprint(), after);
  });
  const later = steps.slice(index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep the index", () => assert.match(plan(), new RegExp(INDEX)));
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Evidence content index checks passed: ${passed.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
