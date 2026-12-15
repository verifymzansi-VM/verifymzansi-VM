#!/usr/bin/env node
// Behaviour checks for 20261215231500_refuse_reused_identity.sql: an ID number
// verified on another account is blocked at upload like a banned one
// (internal.assess_identity_upload), an automatic decline for a banned or
// already verified ID number cannot be sent to a person
// (internal.identity_check_askable), and the member sees it as
// decline_reason identity_blocked (internal.identity_check_summary), never
// which of the two.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Members and staff call as `authenticated` with synthetic claims and a
// live session row; the website's server calls as `service_role`. The script
// runs the update's read-only preflight, checks its refusals, applies it,
// proves apply -> rollback -> apply returns the same fingerprints, then checks
// the rules. Any later updates are applied at the end.
//
//   node --import tsx scripts/test-foundation-refuse-reused-identity.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Every
// person, name, fingerprint, encrypted ID number, session and file receipt is
// synthetic; no object storage and no partner is involved.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  applyWithRollbackCheck,
  assertReadOnlyPreflight,
  openUpdateCheck,
  sqlJsonb,
  sqlLiteral,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261215231500_refuse_reused_identity.sql";
const [PREFLIGHT, ROLLBACK] = [
  ["preflight", ".check.sql"],
  ["rollback", ".down.sql"],
].map(([folder, suffix]) =>
  readFileSync(`database/foundation/${folder}/${UPDATE.replace(/\.sql$/, suffix)}`, "utf8")
);
const ASSESS = "internal.assess_identity_upload(uuid,text,text,text)";
const ASKABLE = "internal.identity_check_askable(private.identity_checks)";
const SUMMARY = "internal.identity_check_summary(private.identity_checks)";
/** Each replaced function: [reviewed md5, the update's md5]. */
const BODIES = {
  [ASSESS]: ["af2b7b7c47b9ff76165a4e8f1b436559", "ec8355fe3797a0ecdc58a0d8494c1cb5"],
  [ASKABLE]: ["f8828a3db145e346fcceefc7d259b2f5", "d20f9a978f86377e47054bb3df9efb86"],
  [SUMMARY]: ["73fdd37368b8112a6e0af490a29e935c", "ad5432395ff703cc50be3f319a463e2a"],
};
const CONSENT = "identity-check-consent-v2";
const NOT_APPLIED =
  /^refuse reused identity: update not applied; reused or banned ID numbers waiting for a person: \d+$/;
const APPLIED =
  /^refuse reused identity: already applied; reused or banned ID numbers waiting for a person: \d+$/;

const opened = await openUpdateCheck(PREFLIGHT);
const { database, check, current, q, json, fails, member, staff, service } = opened;
const { fingerprint, bodyMd5, syntheticMember, preflightRows: preflight } = opened;
/** Random hex of `size` bytes (synthetic ciphertext, IVs, tags and hashes). */
const hex = (size) => randomBytes(size).toString("hex");
/** A synthetic keyed ID-number fingerprint, unique to this run. */
function fp() {
  const digest = createHash("sha256").update(`reused-${randomUUID()}`).digest("base64url");
  return `${digest.slice(0, 42)}Q`;
}
/** A synthetic encrypted ID number and a stored file receipt. */
const encrypted = () => ({
  key_id: "identity-number-v1",
  ciphertext: hex(13),
  iv: hex(12),
  tag: hex(16),
});
const receipt = () => ({ size: 98765, stored_sha256: hex(32), content_sha256: hex(32) });
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);

  syntheticMember("setup");
  q(`create or replace function vmtest.staff_member(p_label text,p_role text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      update auth.sessions set aal='aal2' where id=(m->>'session')::uuid;
      insert into auth.mfa_factors(user_id,factor_type,status) values((m->>'id')::uuid,'totp','verified');
      insert into private.staff_roles(user_id,role) values((m->>'id')::uuid,p_role);
      return m;
    end$$;
    create or replace function vmtest.named_member(p_label text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      perform set_config('session_replication_role','replica',true);
      insert into private.profiles(account_id) values((m->>'id')::uuid) on conflict(account_id) do nothing;
      update private.profiles set legal_first_name='Thando Sipho',legal_last_name='Dlamini' where account_id=(m->>'id')::uuid;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values((m->>'id')::uuid,gen_random_uuid(),'+2784'||lpad(nextval('vmtest.phone_seq')::text,7,'0'));
      perform set_config('session_replication_role','origin',true);
      return m;
    end$$;
    -- An accepted identity with fingerprint p_fp (revoked when p_revoked).
    create or replace function vmtest.accepted(p_owner uuid,p_fp text,p_revoked boolean,p_reviewer uuid) returns void language plpgsql as $$
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by,revoked_at)
        values(p_owner,gen_random_uuid(),p_fp,p_reviewer,case when p_revoked then now() end);
      perform set_config('session_replication_role','origin',true);
    end$$;
    -- A ban of fingerprint p_fp, still running or already over.
    create or replace function vmtest.banned(p_fp text,p_over boolean) returns void language plpgsql as $$
    declare at timestamptz:=case when p_over then now()-interval '6 years' else now() end;
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until)
        values(p_fp,gen_random_uuid(),'fraud',at,at+interval '5 years');
      perform set_config('session_replication_role','origin',true);
    end$$;`);
  const staffMember = (label, role) =>
    json(`select vmtest.staff_member(${sqlLiteral(label)},${sqlLiteral(role)});`);
  const namedMember = (label) => json(`select vmtest.named_member(${sqlLiteral(label)});`);
  // The staff member recorded as the reviewer of synthetic accepted identities.
  let reviewerMember = null;
  const reviewer = () => (reviewerMember ??= staffMember("reviewer", "moderator"));
  const accepted = (who, print, revoked = false) =>
    q(`select vmtest.accepted('${who.id}','${print}',${revoked},'${reviewer().id}');`);
  const banned = (print, over = false) => q(`select vmtest.banned('${print}',${over});`);
  const assess = (who, print) =>
    json(
      service(
        `select api.assess_identity_upload('${who.id}','${print}','${hex(32)}','${hex(32)}');`
      )
    );

  // ------------------------------------------------------------ before
  await check(
    "before the update: the reviewed bodies; another account's ID only raises the risk",
    () => {
      for (const [signature, [reviewed]] of Object.entries(BODIES))
        assert.equal(bodyMd5(signature), reviewed, signature);
      const holder = namedMember("before-holder");
      const copy = namedMember("before-copy");
      const shared = fp();
      accepted(holder, shared);
      assert.deepEqual(assess(copy, shared), { blocked: false, risk_score: 75 });
    }
  );
  await check("preflight: read only, summary only, before the update", () => {
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(rows[0][1], NOT_APPLIED);
    assertReadOnlyPreflight(database, PREFLIGHT);
  });
  await check("a premature rollback and an update over a drifted body are refused", () => {
    const before = fingerprint();
    assert.match(fails(ROLLBACK, "55000"), /refuse reused identity rollback precondition/);
    for (const signature of Object.keys(BODIES)) {
      const live = q(`select pg_get_functiondef('${signature}'::regprocedure);`);
      q(
        `do $$begin execute replace(pg_get_functiondef('${signature}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
      );
      const rows = preflight();
      assert.equal(rows.length, 2, JSON.stringify(rows));
      assert.ok(rows[0][1].startsWith("refuse reused identity: unexpected state;"), rows[0][1]);
      assert.ok(rows[1][1].startsWith(`${signature} is neither the reviewed body`), rows[1][1]);
      assert.match(fails(step.sql, "55000"), /refuse reused identity precondition/);
      q(`${live};`);
    }
    assert.equal(fingerprint(), before);
  });

  // ------------------------------------------------------------- apply
  applyWithRollbackCheck(database, {
    step,
    rollback: ROLLBACK,
    label: "refuse reused identity",
    fingerprint,
    preflightRows: preflight,
    appliedSummary: APPLIED,
    repeatRollback: false,
  });

  await check("the update's bodies; owners, grants and security unchanged", () => {
    for (const [signature, [, updated]] of Object.entries(BODIES))
      assert.equal(bodyMd5(signature), updated, signature);
    const fn = (signature) =>
      json(
        `select jsonb_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'acl',coalesce(proacl::text,'')) from pg_proc where oid='${signature}'::regprocedure;`
      );
    assert.deepEqual(fn(ASSESS), {
      owner: "postgres",
      definer: true,
      acl: "{postgres=X/postgres,service_role=X/postgres}",
    });
    for (const signature of [ASKABLE, SUMMARY])
      assert.deepEqual(fn(signature), {
        owner: "postgres",
        definer: false,
        acl: "{postgres=X/postgres}",
      });
    for (const role of ["anon", "authenticated"])
      assert.equal(
        q(
          `select has_function_privilege('${role}','api.assess_identity_upload(uuid,text,text,text)','execute');`
        ),
        "f",
        role
      );
  });

  // ----------------------------------------------------- upload refusal
  await check("upload: an ID number verified on another account is blocked like a ban", () => {
    const holder = namedMember("holder");
    const copy = namedMember("copy");
    const shared = fp();
    accepted(holder, shared);
    assert.deepEqual(assess(copy, shared), { blocked: true, risk_score: 75 });
    // The holder's own ID number is not blocked for the holder.
    assert.deepEqual(assess(holder, shared), { blocked: false, risk_score: 0 });
    // An ended identity (revoked, for example a closed account) blocks nothing.
    const ended = fp();
    accepted(namedMember("ended-holder"), ended, true);
    assert.deepEqual(assess(copy, ended), { blocked: false, risk_score: 0 });
    // A running ban blocks; a ban whose 5 years are over does not.
    const ban = fp();
    banned(ban);
    assert.equal(assess(copy, ban).blocked, true);
    const over = fp();
    banned(over, true);
    assert.equal(assess(copy, over).blocked, false);
    // A new ID number is not blocked.
    assert.deepEqual(assess(copy, fp()), { blocked: false, risk_score: 0 });
    // Still only the website's server may ask.
    fails(
      member(
        copy,
        `select api.assess_identity_upload('${copy.id}','${shared}','${hex(32)}','${hex(32)}');`
      ),
      "42501"
    );
  });

  // ------------------------------------------------- automatic declines
  const admin = staffMember("admin", "admin");
  json(
    staff(
      admin,
      `select api.set_identity_check_mode('automatic',${sqlLiteral("Owner decision for automatic ID checks.")});`
    )
  );
  const NET = createHash("sha256").update("synthetic network").digest("hex");
  const TYPED = { first_name: "Thando Sipho", last_name: "Dlamini" };
  const startWithSession = (who) => {
    const begun = json(member(who, `select api.start_my_identity_check(${sqlLiteral(CONSENT)});`));
    const session = randomUUID();
    json(
      service(
        `select api.attach_identity_check_session('${begun.check_id}','${session}','https://verify.didit.me/session/${session}','${NET}','phone');`
      )
    );
    return { check: begun.check_id, session };
  };
  /** Records an approved partner result with `print`, as the server would. */
  const finish = (c, print, risk = 10) => {
    json(service(`select api.begin_identity_check_evidence('${c.check}','${c.session}');`));
    return json(
      service(`select api.complete_identity_check('${c.check}','${c.session}','approved',array[]::text[],
        ${sqlJsonb(receipt())},${sqlJsonb(receipt())},${sqlJsonb({ fingerprint: print, encrypted_number: encrypted() })},${sqlJsonb(TYPED)},${risk});`)
    );
  };
  const latest = (who) => json(member(who, "select api.get_identity_check_availability();")).check;
  const ask = (who, c) =>
    member(
      who,
      `select api.ask_person_identity_check('${c.check}','My ID is genuine, please check it by hand.');`
    );

  await check(
    "automatic: an already verified ID number reads identity_blocked; no person can be asked",
    () => {
      const shared = fp();
      accepted(namedMember("auto-holder"), shared);
      const copy = namedMember("auto-copy");
      const c = startWithSession(copy);
      assert.equal(finish(c, shared).status, "declined");
      const seen = latest(copy);
      assert.equal(seen.decline_reason, "identity_blocked");
      assert.equal(seen.can_ask_person, false);
      assert.match(fails(ask(copy, c), "PT409"), /ask_person_unavailable/);
      assert.equal(
        q(`select count(*) from private.verification_current_submissions v
        join private.identity_checks k on k.submission_id=v.submission_id where k.id='${c.check}';`),
        "0"
      );
    }
  );

  await check(
    "automatic: a banned ID number reads identity_blocked; no person can be asked",
    () => {
      const ban = fp();
      banned(ban);
      const m = namedMember("auto-banned");
      const c = startWithSession(m);
      assert.equal(finish(c, ban).status, "declined");
      const seen = latest(m);
      assert.equal(seen.decline_reason, "identity_blocked");
      assert.equal(seen.can_ask_person, false);
      assert.match(fails(ask(m, c), "PT409"), /ask_person_unavailable/);
    }
  );

  await check(
    "automatic: other declines are unchanged (high risk can still go to a person)",
    () => {
      const m = namedMember("auto-risky");
      const c = startWithSession(m);
      assert.equal(finish(c, fp(), 60).status, "declined");
      const seen = latest(m);
      assert.equal(seen.decline_reason, "not_confirmed");
      assert.equal(seen.can_ask_person, true);
      assert.equal(json(ask(m, c)).reused, false);
    }
  );

  await check("preflight after the update: applied, nothing reused waiting", () => {
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(rows[0][1], APPLIED);
    assert.match(rows[0][1], /waiting for a person: 0$/);
  });

  json(
    staff(
      admin,
      `select api.set_identity_check_mode('manual',${sqlLiteral("Back to staff review.")});`
    )
  );

  // ------------------------------------------------- later updates
  applySteps(database, steps.slice(index + 1));
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Refuse reused identity passed: ${opened.passed.length} in ${Math.round((Date.now() - opened.started) / 1000)} s.`
);
