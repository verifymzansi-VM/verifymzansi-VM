#!/usr/bin/env node
// Behaviour checks for 20261130220032_identity_check_consent_v2.sql: the
// consent words of the automatic ID check become 'identity-check-consent-v2',
// and until a later update the earlier words 'identity-check-consent-v1' are
// accepted too, so neither the live website nor the new one is refused.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, runs the update's read-only preflight, checks its refusals, applies it
// (twice: the second changes nothing) and applies any later updates at the end.
//
//   node --import tsx scripts/test-foundation-identity-check-consent-v2.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Every
// person, name and session is synthetic; no partner is involved.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  assertReadOnlyPreflight,
  openUpdateCheck,
  sqlLiteral,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261130220032_identity_check_consent_v2.sql";
const PREFLIGHT = readFileSync(
  `database/foundation/preflight/${UPDATE.replace(/\.sql$/, ".check.sql")}`,
  "utf8"
);
const V1 = "identity-check-consent-v1";
const V2 = "identity-check-consent-v2";
const SIGNATURES = [
  "internal.identity_check_consent_version()",
  "internal.identity_check_consent_required()",
];
const summary = (state, words, v1, v2) =>
  new RegExp(
    `^identity check consent v2: ${state}; mode: \\w+; current words: ${words}; checks with v1: ${v1}; checks with v2: ${v2}$`
  );

const opened = await openUpdateCheck(PREFLIGHT);
const { started, database, check, current, q, json, fails, member, staff } = opened;
const { fingerprint, syntheticMember, passed: checks, preflightRows: preflight } = opened;
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);

  syntheticMember("setup");
  q(`create or replace function vmtest.staff_admin(p_label text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      update auth.sessions set aal='aal2' where id=(m->>'session')::uuid;
      insert into auth.mfa_factors(user_id,factor_type,status) values((m->>'id')::uuid,'totp','verified');
      insert into private.staff_roles(user_id,role) values((m->>'id')::uuid,'admin');
      return m;
    end$$;
    create or replace function vmtest.named_member(p_label text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      perform set_config('session_replication_role','replica',true);
      insert into private.profiles(account_id) values((m->>'id')::uuid) on conflict(account_id) do nothing;
      update private.profiles set legal_first_name='Thando Sipho',legal_last_name='Dlamini' where account_id=(m->>'id')::uuid;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values((m->>'id')::uuid,gen_random_uuid(),'+2783'||lpad(nextval('vmtest.phone_seq')::text,7,'0'));
      perform set_config('session_replication_role','origin',true);
      return m;
    end$$;`);
  const admin = json(`select vmtest.staff_admin('admin');`);
  const namedMember = (label) => json(`select vmtest.named_member(${sqlLiteral(label)});`);
  json(
    staff(
      admin,
      `select api.set_identity_check_mode('staff_final',${sqlLiteral("Didit checks, staff have the final say.")});`
    )
  );
  const startSql = (version) =>
    `select api.start_my_identity_check(${version === null ? "null" : sqlLiteral(version)});`;
  /** Starts a check with `version` and returns the recorded version. */
  const startWith = (version) => {
    const begun = json(member(namedMember(`starts-${version}`), startSql(version)));
    assert.equal(begun.created, true, version);
    return q(`select consent_version from private.identity_checks where id='${begun.check_id}';`);
  };
  const refused = (version) => {
    const m = namedMember(`refused-${version}`);
    fails(member(m, startSql(version)), "PT409", /identity_check_consent_required/);
    assert.equal(
      q(`select count(*) from private.identity_checks where owner_id='${m.id}';`),
      "0",
      String(version)
    );
  };

  // ------------------------------------------------------------ before
  await check("before the update: v1 only, and the preflight says so", () => {
    assert.equal(q("select internal.identity_check_consent_version();"), V1);
    assert.equal(startWith(V1), V1);
    refused(V2);
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(rows[0][1], summary("update not applied", V1, 1, 0));
    assertReadOnlyPreflight(database, PREFLIGHT);
  });

  await check("a drifted function is named by the preflight and refused by the update", () => {
    const before = fingerprint();
    for (const sig of SIGNATURES) {
      const live = q(`select pg_get_functiondef('${sig}'::regprocedure);`);
      q(
        `do $$begin execute replace(pg_get_functiondef('${sig}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
      );
      const rows = preflight();
      assert.equal(rows.length, 2, JSON.stringify(rows));
      assert.match(rows[0][1], /unexpected state/);
      assert.ok(rows[1][1].startsWith(`${sig} is not the reviewed body`), rows[1][1]);
      fails(step.sql, "55000", /identity check consent v2 drift/);
      q(`${live};`);
    }
    assert.equal(fingerprint(), before);
  });

  // ------------------------------------------------------------- apply
  applySteps(database, [step]);
  const applied = fingerprint();
  await check("after the update: v2 is current and both versions start a check", () => {
    assert.equal(q("select internal.identity_check_consent_version();"), V2);
    assert.equal(startWith(V2), V2);
    assert.equal(startWith(V1), V1);
    for (const version of [
      null,
      "",
      "identity-check-consent-v0",
      "identity-check-consent-v3",
      ` ${V2}`,
    ])
      refused(version);
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(rows[0][1], summary("already applied", V2, 2, 1));
  });

  await check("applying it again changes nothing", () => {
    applySteps(database, [step]);
    assert.equal(fingerprint(), applied);
  });

  // ----------------------------------------------------- later updates
  const later = steps.slice(index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep v2 as the current words", () => {
      assert.equal(q("select internal.identity_check_consent_version();"), V2);
    });
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Identity check consent v2 passed: ${checks.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
