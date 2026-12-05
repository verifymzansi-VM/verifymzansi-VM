// Shared helpers for the behaviour checks that run against the throwaway SQL
// lint container (scripts/test-foundation-*.mjs): named checks, psql calls that
// fail with the current check's name, synthetic API-role sessions, replaying
// the updates before the one under test and the read-only preflight check.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { replaySteps } from "./foundation-replay.mjs";
import { controlNativeSqlChild } from "./foundation-native-sql-barrier.mjs";
import { applySteps, startLintDatabase } from "./foundation-sql-lint.mjs";

/** The part of an area check module (openAreaWorld's `stage`) that is
 * running, so a failure names it, not only the module's check. */
let areaStep = null;

/** Named checks; `current()` is the check that is running (for messages),
 * with the area module's part when one is running. */
export function createChecks() {
  const passed = [];
  let current = "start";
  return {
    passed,
    current: () => (areaStep ? `${current} › ${areaStep}` : current),
    check(id, fn) {
      current = id;
      areaStep = null;
      return Promise.resolve(fn()).then(() => {
        passed.push(id);
        console.log(`PASS ${id}`);
      });
    },
  };
}

/** psql helpers for `database` (startLintDatabase) and synthetic sessions:
 * members and staff as `authenticated` with JWT claims and a live session row,
 * server calls as `service_role`. */
export function sqlHelpers(database, current) {
  const run = (sql) => database.psql(`\\set VERBOSITY verbose\n${sql}`, ["-A", "-t"]);
  const q = (sql) => {
    const result = run(sql);
    if (result.status !== 0) throw new Error(`[${current()}] SQL failed: ${result.stderr.trim()}`);
    return result.stdout.trim();
  };
  const json = (sql) => JSON.parse(q(sql));
  const fails = (sql, state, message) => {
    const result = run(sql);
    assert.notEqual(result.status, 0, `[${current()}] expected ${state}, the command succeeded`);
    const sqlstate = /ERROR:\s+([0-9A-Z]{5}):/.exec(result.stderr)?.[1];
    assert.equal(sqlstate, state, `[${current()}] ${result.stderr}`);
    if (message) assert.match(result.stderr, message, `[${current()}] ${result.stderr}`);
    return result.stderr;
  };
  const claims = (user) => ({
    sub: user.id,
    role: "authenticated",
    session_id: user.session,
    aal: "aal1",
    is_anonymous: false,
  });
  const as = (payload, sql) =>
    `\\o /dev/null\nselect set_config('request.jwt.claim.sub','${payload.sub}',false),set_config('request.jwt.claims','${JSON.stringify(payload)}',false);\n\\o\nset role authenticated;\n${sql}`;
  const member = (user, sql) => as(claims(user), sql);
  // A staff session whose authenticator app was verified at `totpAt` (now by
  // default).
  const staff = (user, sql, totpAt = Math.floor(Date.now() / 1000)) =>
    as({ ...claims(user), aal: "aal2", amr: [{ method: "totp", timestamp: totpAt }] }, sql);
  const service = (sql) => `set role service_role;\n${sql}`;
  return { run, q, json, fails, claims, as, member, staff, service };
}

/** An SQL string literal (quotes doubled). */
export const sqlLiteral = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** A jsonb literal, or SQL null for null. */
export const sqlJsonb = (value) =>
  value === null || value === undefined ? "null" : `${sqlLiteral(JSON.stringify(value))}::jsonb`;

/**
 * An Auth user created as GoTrue would (user details, and app details when
 * given, on the same insert, so triggers on auth.users see them), with a live
 * session. `json` is sqlHelpers' json. Returns { id, session }.
 */
export function authSignUp(json, meta, { app, anonymous = false, deleted = false } = {}) {
  return json(`with u as (
      insert into auth.users(id,email,email_confirmed_at,is_anonymous,deleted_at,raw_user_meta_data,raw_app_meta_data)
      values(gen_random_uuid(),${anonymous ? "null" : "'signup-'||gen_random_uuid()||'@example.invalid'"},
        ${anonymous ? "null" : "now()"},${anonymous},${deleted ? "now()" : "null"},${sqlJsonb(meta)},${sqlJsonb(app)})
      returning id),
    s as (insert into auth.sessions(id,user_id,aal) select gen_random_uuid(),id,'aal1' from u returning id,user_id)
    select jsonb_build_object('id',s.user_id,'session',s.id) from s;`);
}

/** For each function signature, whether anon, authenticated and
 * service_role may execute it. */
export function executeGrants(json, signatures) {
  return json(`select jsonb_object_agg(f, (select jsonb_object_agg(r, has_function_privilege(r,f,'execute'))
      from unnest(array['anon','authenticated','service_role']) r))
    from unnest(array[${signatures.map(sqlLiteral).join(",")}]) f;`);
}

/** Replays prelude, candidate.sql and every update before `update` into
 * `database`; returns the replay steps, the update's index and its step. */
export function applyStepsBefore(database, update) {
  const { steps } = replaySteps();
  const index = steps.findIndex((step) => step.label === update);
  assert.ok(index > 0, `${update} is missing`);
  applySteps(database, steps.slice(0, index));
  return { steps, index, step: steps[index] };
}

/** A preflight must not write: in one read-only transaction, a write after it
 * fails with 25006. */
export function assertReadOnlyPreflight(database, preflight) {
  const write = database.psql(`${preflight}\ncreate table vmtest.marker(id uuid);`, [
    "-A",
    "-t",
    "-1",
    "-v",
    "VERBOSITY=verbose",
  ]);
  assert.notEqual(write.status, 0);
  assert.match(write.stderr, /ERROR:\s+25006:/);
}

/**
 * Read-only views of `database` an update's behaviour check uses: the schema
 * fingerprint, the update's preflight result as rows of [kind, detail], a
 * function body's md5 ("missing" when absent), and synthetic members (an
 * Auth user with a live session), written as the database owner.
 */
export function updateCheckViews(database, current, { preflight }) {
  const { q, json } = sqlHelpers(database, current);
  const fingerprintSql = readFileSync("database/foundation/fingerprint.sql", "utf8");
  let membersReady = false;
  return {
    fingerprint: () => q(`set search_path to pg_catalog;\n${fingerprintSql}`),
    preflightRows: () =>
      q(preflight)
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("|")),
    bodyMd5: (signature) =>
      q(
        `select coalesce((select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure('${signature}')),'missing');`
      ),
    syntheticMember: (label) => {
      if (!membersReady) {
        q(`create schema if not exists vmtest;
          -- Verified phone numbers for synthetic members: one sequence, so two
          -- members never share one (verification_phone_unique_active_idx).
          create sequence if not exists vmtest.phone_seq maxvalue 9999999;
          create or replace function vmtest.member(p_label text) returns jsonb language plpgsql as $$
          declare uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); begin
            insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
              values(uid,p_label||'-'||uid||'@example.invalid',now(),jsonb_build_object('display_name','Fixture '||p_label));
            insert into auth.sessions(id,user_id,aal) values(sid,uid,'aal1');
            return jsonb_build_object('id',uid,'session',sid);
          end$$;`);
        membersReady = true;
      }
      return json(`select vmtest.member('${label}');`);
    },
  };
}

/** A plan version that is on sale: `planId` itself; once the Individual slots
 * are on sale (20261113002421_individual_slots_r69.sql), the Individual slot
 * for the same number of days; between the switch to posting-v4
 * (20261112173841_switch_posting_terms_v4.sql), which takes every plan off
 * sale, and that update, a copy published as the next version of the same plan
 * code, as a later catalogue update would. For checks that still buy a plan
 * after later updates (quote it with planQuoteSql). */
export function planOnSale(q, planId) {
  if (
    q(
      `select count(*) from private.plan_versions where id='${planId}' and is_public and retired_at is null;`
    ) === "1"
  )
    return planId;
  const slot = q(`select coalesce((select s.id::text from private.plan_versions s
      join private.plan_versions p on p.id='${planId}' and p.duration_days=s.duration_days
    where s.plan_code in ('individual_30d','individual_90d','individual_180d') and s.is_public
      and s.retired_at is null order by s.version desc limit 1),'');`);
  if (slot) return slot;
  return q(`insert into private.plan_versions (plan_code, version, area, label, price_cents, currency, duration_days,
      slot_capacity, activations_per_period, activation_period_days, max_photos, max_videos, addon_capabilities)
    select p.plan_code, (select max(x.version)+1 from private.plan_versions x where x.plan_code=p.plan_code), p.area,
      p.label, p.price_cents, p.currency, p.duration_days, p.slot_capacity, p.activations_per_period,
      p.activation_period_days, p.max_photos, p.max_videos, p.addon_capabilities
    from private.plan_versions p where p.id='${planId}' returning id;`).split("\n")[0];
}

/** The member's quote for one slot of plan `planId`, as the website makes it:
 * with api.start_slot_checkout (the cooling-off consent, the shown total) once
 * 20261113002421_individual_slots_r69.sql is applied, for a member whose ID
 * review is accepted (slotBuyer gives `owner` one); before it with
 * api.start_checkout. */
export function planQuoteSql(q, member, owner, planId) {
  const slots =
    q(
      "select to_regprocedure('api.start_slot_checkout(uuid,integer,bigint,boolean)') is not null;"
    ) === "t";
  if (!slots) return member(owner, `select api.start_checkout('${planId}',null);`);
  slotBuyer(q, owner.id);
  const price = q(`select price_cents from private.plan_versions where id='${planId}';`);
  return member(owner, `select api.start_slot_checkout('${planId}',1,${price},true);`);
}

/** Gives `ownerId` an accepted ID review for the slot checkout: a synthetic
 * identity fingerprint answered by a stand-in internal.current_verified_identity
 * that keeps the installed body for everyone else (identity review has its own
 * suites). Installed once per database, only by checks that buy a slot. */
function slotBuyer(q, ownerId) {
  if (q("select to_regclass('vmtest_slots.buyers') is null;") === "t") {
    const installed = q(
      "select prosrc from pg_proc where oid='internal.current_verified_identity(uuid)'::regprocedure;"
    )
      .trim()
      .replace(/;\s*$/, "");
    q(`create schema vmtest_slots;
      create table vmtest_slots.buyers(owner_id uuid primary key, fingerprint text not null);
      create or replace function internal.current_verified_identity(p_owner uuid) returns text
        language sql set search_path to 'pg_catalog' as $fn$
        select coalesce((select b.fingerprint from vmtest_slots.buyers b where b.owner_id=p_owner
            and exists(select 1 from private.current_account_access a where a.id=p_owner)),
          (${installed})) $fn$;`);
  }
  q(`insert into vmtest_slots.buyers(owner_id,fingerprint) values('${ownerId}',
      left(translate(encode(sha256(convert_to('slot-buyer-${ownerId}','UTF8')),'base64'),'+/=','-_'),42)||'A')
    on conflict do nothing;`);
}

/**
 * Synthetic members and staff for the staff payment checks (schema vmtest):
 * members with a live session, staff with an AAL2 session, a verified
 * authenticator app and a role, and an accepted ID review (a synthetic
 * identity fingerprint answered by a stand-in internal.current_verified_identity
 * that reads the accepted identity facts). Written as the database owner.
 */
export function installStaffPaymentWorld(q, json) {
  q(`create schema vmtest;
    -- Verified phone numbers come from one sequence, so two members never
    -- share one (verification_phone_unique_active_idx).
    create sequence if not exists vmtest.phone_seq maxvalue 9999999;
    create function vmtest.member(p_label text) returns jsonb language plpgsql as $$
    declare uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); begin
      insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
        values(uid,p_label||'-'||uid||'@example.invalid',now(),jsonb_build_object('display_name','Fixture '||p_label));
      insert into auth.sessions(id,user_id,aal) values(sid,uid,'aal1');
      return jsonb_build_object('id',uid,'session',sid);
    end$$;
    create function vmtest.staff(p_label text,p_role text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      update auth.sessions set aal='aal2' where id=(m->>'session')::uuid;
      insert into auth.mfa_factors(user_id,factor_type,status) values((m->>'id')::uuid,'totp','verified');
      insert into private.staff_roles(user_id,role) values((m->>'id')::uuid,p_role);
      return m;
    end$$;
    create function vmtest.verified(p_owner uuid,p_staff uuid,p_fp text) returns void language plpgsql as $$
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by)
        values(p_owner,gen_random_uuid(),p_fp,p_staff);
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values(p_owner,gen_random_uuid(),'+2782'||lpad(nextval('vmtest.phone_seq')::text,7,'0'));
      insert into private.verification_localities(owner_id,province_id,city_id) values(p_owner,'gp','gp_johannesburg');
      perform set_config('session_replication_role','origin',true);
    end$$;
    create or replace function internal.current_verified_identity(p_owner uuid) returns text
      language sql set search_path to 'pg_catalog' as $fn$
      select f.identity_hmac from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null
        and exists(select 1 from private.current_account_access a where a.id=p_owner) $fn$;`);
  const fingerprintOf = (label) =>
    `${createHash("sha256").update(`person-${label}`).digest("base64url").slice(0, 42)}A`;
  const user = (label) => json(`select vmtest.member('${label}');`);
  const staffUser = (label, role) => json(`select vmtest.staff('${label}','${role}');`);
  /** Gives `person` (labelled `label`) an accepted ID review by `reviewer`. */
  const verify = (person, reviewer, label) =>
    q(`select vmtest.verified('${person.id}','${reviewer.id}','${fingerprintOf(label)}');`);
  return { user, staffUser, verify };
}

/**
 * A completed Individual slot order of `owner`: quoted with the cooling-off
 * consent, its Ozow request attached and settled through the service command
 * as the notice handler does, with Ozow's transaction id `tx` (by default
 * "tx-<payment id>"). Returns the payment id, transaction and amount.
 */
export function completeSlotOrder({ q, json, member, service }, owner, plan, slots, tx) {
  const quoted = json(
    member(
      owner,
      `select api.start_slot_checkout('${plan.id}',${slots},${plan.cents * slots},true);`
    )
  );
  const paymentId = quoted.payment_id;
  const transaction = tx ?? `tx-${paymentId}`;
  const lease = json(service(`select api.claim_checkout_request('${paymentId}','${owner.id}');`));
  if (!lease.checkout_url)
    q(
      service(
        `select api.complete_checkout_request('${paymentId}','${owner.id}','${lease.claim_token}','req-${paymentId}','https://one.ozow.com/checkout/req-${paymentId}');`
      )
    );
  const row = json(
    `select jsonb_build_object('ref',merchant_reference,'amount',amount_cents) from private.payments where id='${paymentId}';`
  );
  const event = {
    payload_sha256: createHash("sha256").update(`event-${paymentId}-complete`).digest("hex"),
    merchant_reference: row.ref,
    provider_request_id: `req-${paymentId}`,
    provider_transaction_id: transaction,
    status: "complete",
    amount_cents: Number(row.amount),
    currency: "ZAR",
  };
  const settled = json(
    service(`select api.apply_provider_event($e$${JSON.stringify(event)}$e$::jsonb);`)
  );
  assert.equal(settled.outcome, "completed");
  return { id: paymentId, tx: transaction, cents: Number(row.amount) };
}

/**
 * Apply -> rollback -> apply on the throwaway database: `after` must differ
 * from `before`, the rollback must restore `before` (twice in a row), and
 * applying again (twice) must give `after`. `preflightSummary` reads the
 * preflight's summary line; it must say "not applied" after the rollback.
 */
function assertApplyRollbackApply(
  database,
  { step, rollback, label, fingerprint, before, after, preflightSummary, repeatRollback = false }
) {
  assert.notEqual(after, before);
  applySteps(database, [{ label: `${label} rollback`, sql: rollback }]);
  assert.equal(fingerprint(), before, "the rollback leaves the pre-update schema");
  assert.match(preflightSummary(), /: update not applied/);
  if (repeatRollback) {
    applySteps(database, [{ label: `${label} rollback again`, sql: rollback }]);
    assert.equal(fingerprint(), before, "a repeated rollback changes nothing");
  }
  applySteps(database, [step]);
  assert.equal(fingerprint(), after, "re-applying gives the same schema");
  applySteps(database, [step]);
  assert.equal(fingerprint(), after, "a repeated run changes nothing");
}

/**
 * Opens an update's behaviour check: named checks, a throwaway lint database,
 * its psql helpers and the update's read-only views (`preflight` is the
 * preflight SQL). The caller stops `database` in a `finally`.
 */
export async function openUpdateCheck(preflight) {
  const started = Date.now();
  const checks = createChecks();
  const database = await startLintDatabase({ log: (line) => console.log(line) });
  return {
    started,
    database,
    ...checks,
    ...sqlHelpers(database, checks.current),
    ...updateCheckViews(database, checks.current, { preflight }),
  };
}

/**
 * Applies the update `step`, checks that its preflight then shows only the
 * summary and that it matches `appliedSummary`, and proves apply -> rollback
 * -> apply (assertApplyRollbackApply).
 */
export function applyWithRollbackCheck(
  database,
  { step, rollback, label, fingerprint, preflightRows, appliedSummary, repeatRollback = false }
) {
  const before = fingerprint();
  applySteps(database, [step]);
  const after = fingerprint();
  const rows = preflightRows();
  assert.deepEqual(
    rows.map((r) => r[0]),
    ["summary"],
    JSON.stringify(rows)
  );
  assert.match(rows[0][1], appliedSummary);
  assertApplyRollbackApply(database, {
    step,
    rollback,
    label,
    fingerprint,
    before,
    after,
    preflightSummary: () => preflightRows()[0][1],
    repeatRollback,
  });
}

/**
 * A premature rollback and an update over a drifted body are both refused,
 * changing nothing: the rollback with its precondition, and for each function
 * in `signatures` (given one extra space at the start of its body) the
 * preflight names it and the update fails with `drift`.
 */
export function assertDriftRefused(
  { q, fails, fingerprint, preflightRows },
  { rollback, updateSql, signatures, drift }
) {
  const before = fingerprint();
  assert.match(fails(rollback, "55000"), /rollback precondition/);
  assert.equal(fingerprint(), before);
  for (const sig of signatures) {
    const live = q(`select pg_get_functiondef('${sig}'::regprocedure);`);
    q(
      `do $$begin execute replace(pg_get_functiondef('${sig}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
    );
    const rows = preflightRows();
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.match(rows[0][1], /unexpected state/);
    assert.ok(rows[1][1].startsWith(`${sig} is not the reviewed body`), rows[1][1]);
    assert.match(fails(updateSql, "55000"), drift);
    q(`${live};`);
  }
  assert.equal(fingerprint(), before);
}

/** A long-lived psql session in the lint container `name`; exec(sql) resolves
 * with the statement's output. One statement at a time per session. */
function openPsqlSession(name) {
  const child = spawn(
    "docker",
    ["exec", "-i", name, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres"],
    { windowsHide: true }
  );
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  let out = "";
  let err = "";
  let waiting = null;
  let sequence = 0;
  const settle = () => {
    if (!waiting) return;
    const at = out.indexOf(waiting.marker + "\n");
    if (at < 0) return;
    const body = out.slice(0, at).replace(/\r/g, "").trim();
    out = out.slice(at + waiting.marker.length + 1);
    const { resolve, reject } = waiting;
    waiting = null;
    if (!body) reject(new Error(`psql returned nothing: ${err.trim()}`));
    else resolve(body);
    err = "";
  };
  child.stdout.on("data", (chunk) => {
    out += chunk;
    settle();
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });
  return {
    exec: (statement) =>
      new Promise((resolve, reject) => {
        const marker = `@@vm-session-${++sequence}`;
        waiting = { marker, resolve, reject };
        child.stdin.write(`${statement}\n\\echo ${marker}\n`);
      }),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

/**
 * Calls the production API commands on the replayed schema the way PostgREST
 * does, with synthetic Auth users and sessions written as the database owner.
 * `rpc(name, body, principal, service)` returns `{status, data}`: a refusal's
 * data is `{code, message, details, hint}` and its status is mapped from the
 * SQL state as PostgREST maps it; `call` requires 200 and returns the data. A
 * principal is null (anon), a `person`, or a `staffPerson` (AAL2 session,
 * verified authenticator app, an authenticator code from now). `api(principal)`
 * is the `{rpc}` client the src/lib/foundation adapters take. Calls made at
 * the same time run on separate sessions, as through PostgREST's pool, so
 * they can wait on each other. Each call runs in a subtransaction (schema vmrpc); with an
 * owner id, `invoke` fingerprints that owner's rows with vmrpc.digest (the
 * caller defines it) before and after the call and rolls the call back.
 */
export function openRpcHarness(database, { q, json }) {
  q(`create schema vmrpc;
    create function vmrpc.try(p_role text,p_claims jsonb,p_call text,p_owner uuid) returns jsonb
    language plpgsql as $$
    declare v_data jsonb; v_ok boolean:=false; v_state text; v_message text; v_detail text; v_hint text;
      v_before jsonb; v_after jsonb; v_changed text[]:='{}';
    begin
      -- Once the second sign-in step exists
      -- (20261205172924_session_limits_and_member_second_step.sql), a member
      -- who must have an authenticator app (an organisation administrator or a
      -- live business sticker) has set one up and entered its code, as the
      -- website makes them: a verified app, an aal2 session and token. Staff
      -- principals keep the session the check built (their aal1 copies stay
      -- aal1). scripts/test-foundation-member-second-step.mjs checks the
      -- refusals themselves. A member who has an app keeps entering its code
      -- after the reason ends (a sticker revoked), as Supabase asks of anyone
      -- with a verified factor.
      -- (Nested: the inner condition names tables older replays lack.)
      if p_role='authenticated' and p_claims->>'aal' is distinct from 'aal2'
        and to_regprocedure('internal.member_second_step(uuid,jsonb)') is not null then
      if not exists(select 1 from private.staff_roles r where r.user_id=(p_claims->>'sub')::uuid)
        and (exists(select 1 from auth.mfa_factors f where f.user_id=(p_claims->>'sub')::uuid
            and f.factor_type='totp' and f.status='verified')
          or exists(select 1 from private.organisation_admins a where a.account_id=(p_claims->>'sub')::uuid)
          or exists(select 1 from private.frontend_business_checks c where c.owner_id=(p_claims->>'sub')::uuid
            and c.status='approved' and c.revoked_at is null and c.expires_at>clock_timestamp())) then
        insert into auth.mfa_factors(user_id,factor_type,status)
          select (p_claims->>'sub')::uuid,'totp','verified' where not exists(select 1 from auth.mfa_factors f
            where f.user_id=(p_claims->>'sub')::uuid and f.factor_type='totp' and f.status='verified');
        update auth.sessions set aal='aal2' where id::text=p_claims->>'session_id';
        p_claims:=p_claims||jsonb_build_object('aal','aal2','amr',coalesce(p_claims->'amr','[]'::jsonb)
          ||jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from now())::bigint)));
      end if;
      end if;
      if p_owner is not null then execute 'select vmrpc.digest($1)' into v_before using p_owner; end if;
      begin
        perform set_config('request.jwt.claims',coalesce(p_claims::text,''),true);
        perform set_config('request.jwt.claim.sub',coalesce(p_claims->>'sub',''),true);
        perform set_config('role',p_role,true);
        execute p_call into v_data;
        perform set_config('role','none',true);
        v_ok:=true;
        if p_owner is not null then
          execute 'select vmrpc.digest($1)' into v_after using p_owner;
          select coalesce(array_agg(k order by k),'{}') into v_changed from jsonb_object_keys(v_before) k
            where v_before->k is distinct from v_after->k;
          raise exception using errcode='VMRB0';
        end if;
      exception
        when sqlstate 'VMRB0' then null;
        when others then
          get stacked diagnostics v_state=returned_sqlstate,v_message=message_text,
            v_detail=pg_exception_detail,v_hint=pg_exception_hint;
      end;
      return jsonb_build_object('ok',v_ok,'data',v_data,'code',v_state,'message',v_message,
        'details',v_detail,'hint',v_hint,'changed',to_jsonb(v_changed));
    end$$;`);
  const catalogue = json(
    "select json_agg(json_build_object('name',p.proname,'definer',p.prosecdef," +
      "'anon',has_function_privilege('anon',p.oid,'execute')," +
      "'authenticated',has_function_privilege('authenticated',p.oid,'execute')," +
      "'service',has_function_privilege('service_role',p.oid,'execute')," +
      "'args',coalesce((select json_agg(json_build_object('name',p.proargnames[i+1],'type',format_type(p.proargtypes[i],null)) order by i) from generate_series(0,p.pronargs-1) i),'[]'::json)) order by p.proname) " +
      "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='api';"
  );
  const types = new Map(
    catalogue.map((fn) => [fn.name, new Map(fn.args.map((a) => [a.name, a.type]))])
  );
  const literal = (value, type) => {
    if (value === null || value === undefined) return `null::${type}`;
    if (type.endsWith("[]"))
      return `array[${value.map((v) => literal(v, type.slice(0, -2))).join(",")}]::${type}`;
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return `'${text.replaceAll("'", "''")}'::${type}`;
  };
  const callSql = (name, body) => {
    const argTypes = types.get(name);
    assert.ok(argTypes, `unknown command ${name}`);
    const args = Object.entries(body ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([arg, value]) => {
        assert.ok(argTypes.has(arg), `${name} has no argument ${arg}`);
        return `${arg}=>${literal(value, argTypes.get(arg))}`;
      });
    return `select to_jsonb(api.${name}(${args.join(",")}))`;
  };
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  // A principal's role and JWT claims, as PostgREST would set them.
  const claimsOf = (principal) => {
    // A principal is found by its token (a copy may carry another token, such
    // as the AAL1 token of the same session).
    if (typeof principal === "string" && principal !== "service")
      principal = byToken.get(principal);
    else if (principal?.token && byToken.has(principal.token))
      principal = byToken.get(principal.token);
    if (principal === "service") return ["service_role", { role: "service_role" }];
    if (!principal) return ["anon", { role: "anon" }];
    const base = {
      sub: principal.id,
      role: "authenticated",
      email: principal.email,
      session_id: principal.session,
      aal: "aal1",
      is_anonymous: false,
      // Details the member can edit themselves (GoTrue user_metadata).
      ...(principal.userMetadata ? { user_metadata: principal.userMetadata } : {}),
    };
    if (!principal.staff)
      return ["authenticated", { ...base, amr: [{ method: "password", timestamp: nowSeconds() }] }];
    return [
      "authenticated",
      {
        ...base,
        aal: "aal2",
        amr: [
          { method: "totp", timestamp: principal.totpAt ?? nowSeconds() },
          { method: "password", timestamp: nowSeconds() },
        ],
      },
    ];
  };
  // The HTTP status PostgREST gives a result.
  const statusOf = (result, role) => {
    if (result.ok) return 200;
    if (result.code === "42501") return role === "anon" ? 401 : 403;
    if (/^PT\d{3}$/.test(result.code)) return Number(result.code.slice(2));
    if (["23505", "23503", "40001"].includes(result.code)) return 409;
    if (result.code === "P0002" || result.code === "PGRST202") return 404;
    return 400;
  };
  // Like PostgREST's connection pool: a call takes an idle session, or opens
  // one, so calls made at the same time run at the same time.
  const sessions = [];
  const idle = [];
  const tag = `$vmcall${createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 8)}$`;
  const invoke = async (name, body, principal, ownerId = null) => {
    const [role, claims] = claimsOf(principal);
    // An unknown command is a mistake in the check (a misspelt name would
    // otherwise pass as a refusal). PostgREST finds no function for an unknown
    // argument (404). Undefined arguments are left out, as supabase-js's JSON
    // body leaves them out.
    const argTypes = types.get(name);
    if (!argTypes) throw new Error(`unknown command api.${name}`);
    if (Object.keys(body ?? {}).some((arg) => body[arg] !== undefined && !argTypes.has(arg)))
      return { ok: false, code: "PGRST202", message: "Could not find the function", details: null };
    const statement = callSql(name, body);
    assert.ok(!statement.includes(tag));
    let session = idle.pop();
    if (!session) {
      session = openPsqlSession(database.name);
      sessions.push(session);
    }
    try {
      const out = await session.exec(
        `select vmrpc.try('${role}',${literal(claims, "jsonb")},${tag}${statement}${tag},${ownerId ? `'${ownerId}'` : "null"});`
      );
      return JSON.parse(out);
    } finally {
      idle.push(session);
    }
  };
  const rpc = async (name, body, principal, service = false) => {
    const who = service ? "service" : (principal ?? null);
    const result = await invoke(name, body, who);
    if (!result.ok && process.env.VM_RPC_DEBUG)
      console.error(
        `rpc ${name} refused: ${result.code} ${result.message} ${result.details ?? ""}`
      );
    return {
      status: statusOf(result, claimsOf(who)[0]),
      data: result.ok
        ? result.data
        : {
            code: result.code,
            message: result.message,
            details: result.details || null,
            hint: result.hint || null,
          },
    };
  };
  const call = async (name, body, principal, service = false) => {
    const response = await rpc(name, body, principal, service);
    assert.equal(response.status, 200, `${name}: ${JSON.stringify(response.data)}`);
    return response.data;
  };
  // The {rpc} client the adapters take (supabase-js: a thenable with
  // abortSignal), answering {data, error} as PostgREST would.
  // `observe({name, status, code, details})` sees each call's outcome.
  const api = (principal, observe = () => {}) => ({
    rpc: (name, body) => {
      const promise = rpc(name, body ?? {}, principal).then((response) => {
        const failed = response.status !== 200;
        observe({
          name,
          status: response.status,
          code: failed ? response.data.code : null,
          details: failed ? response.data.details : null,
        });
        return failed
          ? { data: null, error: response.data, status: response.status }
          : { data: response.data, error: null, status: 200 };
      });
      const builder = {
        abortSignal: () => builder,
        then: (resolve, reject) => promise.then(resolve, reject),
      };
      return builder;
    },
  });
  // A token is a JWT-shaped string whose payload carries the claims (no
  // signature: the caller is set from the claims, as PostgREST does once it
  // has verified a token); rpc looks the principal up by it.
  const byToken = new Map();
  const tokenOf = (user) => {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { ...claimsOf({ ...user, token: undefined })[1], jti: randomUUID() };
    const token = [part({ alg: "none" }), part(claims), "unsigned"].join(".");
    byToken.set(token, user);
    return token;
  };
  // A member: an Auth user with a live session; a staff person also has an
  // AAL2 session, a verified authenticator app and the role.
  const person = (label, role, staff = false) => {
    const user =
      json(`with u as (insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
        select id,'${label}-'||id||'@example.invalid',now(),jsonb_build_object('display_name','Fixture '||initcap('${label}'))
        from (select gen_random_uuid() id) g returning id,email),
      s as (insert into auth.sessions(id,user_id,aal)
        select gen_random_uuid(),id,'${role === undefined ? "aal1" : "aal2"}' from u returning id),
      f as (insert into auth.mfa_factors(user_id,factor_type,status)
        select id,'totp','verified' from u where ${role !== undefined})
      select jsonb_build_object('id',u.id,'session',s.id,'email',u.email) from u,s;`);
    if (role) q(`insert into private.staff_roles(user_id,role) values('${user.id}','${role}');`);
    if (staff) user.staff = true;
    user.token = tokenOf(user);
    return user;
  };
  const staffPerson = (label, role) => {
    const user = person(label, role ?? null, true);
    user.refresh = async () => user;
    return user;
  };
  return {
    invoke,
    rpc,
    call,
    api,
    catalogue,
    literal,
    callSql,
    claimsOf,
    tokenFor: (principal) => tokenOf({ ...principal, token: undefined }),
    person,
    staffPerson,
    close: () => sessions.forEach((session) => session.close()),
  };
}

/**
 * The world the area checks in scripts/lib/foundation-*-checks.mjs run in, on
 * the replayed schema: the RPC harness (openRpcHarness), `sql`/`sqlFails` as
 * the database owner, `record(id)` (a passed check of `checks`), members who
 * accepted the current posting terms (`createUser`), staff (`createStaff`),
 * an identity reviewer, and an admin and a governor who hold an accepted ID
 * review of their own (staff review posts and payments only then). `fixture`
 * verifies members (createTrustedPostingFixture).
 */
export async function openAreaWorld(database, checks, { createTrustedPostingFixture }) {
  // Messages name the area module's part too (createChecks' current already
  // does; a suite's own current does not).
  const current = () => {
    const name = checks.current();
    return areaStep && !name.endsWith(areaStep) ? `${name} › ${areaStep}` : name;
  };
  const helpers = sqlHelpers(database, current);
  const harness = openRpcHarness(database, helpers);
  // A failed statement throws with the server's message in stderr too.
  const sql = (statement) => {
    try {
      return helpers.q(statement);
    } catch (error) {
      error.stderr = error.message;
      throw error;
    }
  };
  const sqlFails = (statement, state) => helpers.fails(statement, state);
  const record = (id) => {
    checks.passed.push(id);
    console.log(`PASS ${id}`);
    areaStep = `after ${id}`;
  };
  const stage = (name) => {
    areaStep = name;
  };
  let sequence = 0;
  const acceptPostingTerms = async (member) => {
    const terms = await harness.call("get_current_posting_terms", {}, member);
    await harness.call(
      "accept_posting_terms",
      { p_version: terms.version, p_document_hash: terms.document_hash },
      member
    );
  };
  const createUser = async (label, { postingTerms = true } = {}) => {
    const user = harness.person(`${label}-${++sequence}`);
    if (postingTerms) await acceptPostingTerms(user);
    return user;
  };
  const createStaff = async (label, role) => {
    const user = harness.staffPerson(`${label}-${++sequence}`, role);
    // The same session before its authenticator code: an AAL1 token.
    user.aal1 = harness.tokenFor({ ...user, staff: false });
    await acceptPostingTerms(user);
    return user;
  };
  const identityReviewer = await createStaff("identity-reviewer", "governor");
  const fixture = createTrustedPostingFixture({
    rpc: harness.rpc,
    sql,
    reviewer: identityReviewer,
  });
  const admin = await createStaff("area-admin", "admin");
  const reviewer = await createStaff("area-reviewer", "governor");
  await fixture.ready(admin);
  await fixture.ready(reviewer);
  // A second connection (controlNativeSqlChild): its barrier resolves when
  // the statement prints EVIDENCE_LOCK_HELD; with { hold: true } the
  // transaction stays open until release() (commit) or close() (rollback).
  const controlledSql = (statement, options) =>
    controlNativeSqlChild(
      spawn(
        "docker",
        [
          "exec",
          "-i",
          database.name,
          "psql",
          "-U",
          "postgres",
          "-d",
          "postgres",
          "-v",
          "ON_ERROR_STOP=1",
          "-At",
        ],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
      ),
      statement,
      options
    );
  // Waits until at least `minimumWaiters` calls of command `name` wait on a
  // lock.
  const awaitQueuedRpc = async (name, minimumWaiters = 1) => {
    assert.match(name, /^[a-z_0-9]+$/);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (
        Number(
          sql(
            `select count(*) from pg_stat_activity where wait_event_type='Lock' and query like '%api.${name}(%' and pid<>pg_backend_pid();`
          )
        ) >= minimumWaiters
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`${name} did not queue on its lock`);
  };
  return {
    controlledSql,
    awaitQueuedRpc,
    publicApi: harness.api(null),
    // The platform schemas (such as realtime) belong to the database owner here.
    componentSql: sql,
    verificationFixture: fixture,
    createReviewer: async () => reviewer,
    staff: { admin },
    deleteTrackedUser: async (id) => sql(`delete from auth.users where id='${id}';`),
    ...harness,
    sql,
    sqlFails,
    json: helpers.json,
    record,
    stage,
    createUser,
    createStaff,
    acceptPostingTerms,
    identityReviewer,
    fixture,
    admin,
    reviewer,
    fixtureAdminId: admin.id,
  };
}
