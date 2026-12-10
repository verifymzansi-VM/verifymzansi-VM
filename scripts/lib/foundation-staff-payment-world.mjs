// Shared synthetic world for the staff payment behaviour checks
// (scripts/test-foundation-staff-payment-fixes.mjs and
// scripts/test-foundation-staff-invoice-payments.mjs) on the throwaway SQL lint
// container: an update's companions and read-only views, members and staff
// written directly as the database owner, a second psql session for races, and
// the apply -> rollback -> apply check. Nothing here can reach a hosted database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  assertReadOnlyPreflight,
  createChecks,
  sqlHelpers,
} from "./foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./foundation-sql-lint.mjs";

/** The Individual slots on sale since 20261113002421_individual_slots_r69.sql. */
export const P30 = { id: "d6ca48e5-43be-40df-8d8c-72c98a6fda96", cents: 6900 };
export const P180 = { id: "ce4ef578-344a-4816-ab6a-6961bec46621", cents: 41400 };
export const sha = (text) => createHash("sha256").update(text).digest("hex");
/** A synthetic identity fingerprint for a label. */
export const fingerprintOf = (label) =>
  `${createHash("sha256").update(`person-${label}`).digest("base64url").slice(0, 42)}A`;

/**
 * Replays every update before `update` into `database` and returns the SQL
 * helpers with the update's step, its preflight and rollback companions, the
 * schema fingerprint and the preflight result as rows of [kind, detail].
 */
export function updateCheckKit(database, update, current) {
  const companion = (folder, suffix) =>
    readFileSync(`database/foundation/${folder}/${update.replace(/\.sql$/, suffix)}`, "utf8");
  const preflightSql = companion("preflight", ".check.sql");
  const rollbackSql = companion("rollback", ".down.sql");
  const fingerprintSql = readFileSync("database/foundation/fingerprint.sql", "utf8");
  const replay = applyStepsBefore(database, update);
  const helpers = sqlHelpers(database, current);
  const { q } = helpers;
  return {
    ...replay,
    ...helpers,
    preflightSql,
    rollbackSql,
    asRole: (role, sql) => `set role ${role};\n${sql}`,
    fingerprint: () => q(`set search_path to pg_catalog;\n${fingerprintSql}`),
    preflight: () =>
      q(preflightSql)
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("|")),
    count: (sql) => Number(q(`select count(*) from ${sql};`)),
  };
}

/**
 * Creates schema vmtest: members (an Auth user with a live session; returns
 * id, session and email), staff (AAL2 session, verified authenticator app, a
 * role), accepted and ended identity reviews, posts, and the stand-in for
 * internal.current_verified_identity (the member's current accepted fact).
 */
export function createPaymentWorld({ q, json }) {
  q(`create schema vmtest;
    -- Verified phone numbers come from one sequence, so two members never
    -- share one (verification_phone_unique_active_idx).
    create sequence if not exists vmtest.phone_seq maxvalue 9999999;
    create function vmtest.member(p_label text) returns jsonb language plpgsql as $$
    declare uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); mail text; begin
      mail:=p_label||'-'||uid||'@example.invalid';
      insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
        values(uid,mail,now(),jsonb_build_object('display_name','Fixture '||p_label));
      insert into auth.sessions(id,user_id,aal) values(sid,uid,'aal1');
      return jsonb_build_object('id',uid,'session',sid,'email',mail);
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
    -- An ended accepted review: the account was once reviewed as that person.
    create function vmtest.past_identity(p_owner uuid,p_staff uuid,p_fp text) returns void language plpgsql as $$
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by,revoked_at)
        values(p_owner,gen_random_uuid(),p_fp,p_staff,now());
      perform set_config('session_replication_role','origin',true);
    end$$;
    -- A full accepted ID review, as internal.frontend_business_identity_reviewed
    -- reads it: a decided ID case, its submission with a clean ID photo and
    -- selfie, and the accepted fact naming that submission.
    create function vmtest.reviewed(p_owner uuid,p_staff uuid,p_fp text) returns void language plpgsql as $$
    declare cid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); ia uuid:=gen_random_uuid(); fa uuid:=gen_random_uuid();
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.evidence_cases(id,subject_id,kind,status,version) values(cid,p_owner,'kyc','decided',2);
      insert into private.evidence_artifacts(id,case_id,owner_id,purpose,object_key,state,sha256)
        values(ia,cid,p_owner,'id_front','fixture/'||ia,'clean',repeat('a',64)),
          (fa,cid,p_owner,'selfie','fixture/'||fa,'clean',repeat('b',64));
      insert into private.verification_identity_submissions(id,case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,
          identity_hmac,identity_key_id,number_ciphertext,number_iv,number_tag,encryption_key_id,receipt_id,recipe,risk_score)
        values(sid,cid,p_owner,1,ia,fa,p_fp,'identity-match-v1',
          repeat('a',26),repeat('b',24),repeat('c',32),'identity-number-v1',gen_random_uuid(),'manual-id-selfie-v1',10);
      insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by) values(p_owner,sid,p_fp,p_staff);
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values(p_owner,gen_random_uuid(),'+2782'||lpad((abs(hashtext(p_owner::text))%10000000)::text,7,'0'));
      insert into private.verification_localities(owner_id,province_id,city_id) values(p_owner,'gp','gp_johannesburg');
      perform set_config('session_replication_role','origin',true);
    end$$;
    create function vmtest.post(p_owner uuid,p_kind text,p_area text) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); cat text; begin
      select c.category_key into cat from private.post_category_contracts c
        where c.kind=p_kind and c.area=p_area order by c.category_key limit 1;
      insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
        values(pid,p_owner,p_kind,p_area,cat,(select a.key from private.category_activities a join private.categories c on c.key=a.category_key
          where a.category_key=cat and c.activity_required order by a.key limit 1),
          'Fixture '||p_kind||' '||left(pid::text,8),'A synthetic description long enough for every rule.','gp','gp_johannesburg');
      if p_kind='listing' then insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
      elsif p_kind='business' then insert into private.business_details(post_id) values(pid); end if;
      return pid;
    end$$;
    create or replace function internal.current_verified_identity(p_owner uuid) returns text
      language sql set search_path to 'pg_catalog' as $fn$
      select f.identity_hmac from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null
        and exists(select 1 from private.current_account_access a where a.id=p_owner) $fn$;`);
  const user = (label) => json(`select vmtest.member('${label}');`);
  const staffUser = (label, role) => json(`select vmtest.staff('${label}','${role}');`);
  return {
    user,
    staffUser,
    /** A member with an accepted ID review, reviewed by `reviewer`. */
    verified: (label, reviewer) => {
      const m = user(label);
      m.fingerprint = fingerprintOf(label);
      q(`select vmtest.verified('${m.id}','${reviewer.id}','${m.fingerprint}');`);
      return m;
    },
    /** A member with a full accepted ID review (ID photo, selfie, decided case),
     * which the business checks need. */
    reviewedId: (label, reviewer) => {
      const m = user(label);
      m.fingerprint = fingerprintOf(label);
      q(`select vmtest.reviewed('${m.id}','${reviewer.id}','${m.fingerprint}');`);
      return m;
    },
    review: (person, reviewer, label) =>
      q(`select vmtest.verified('${person.id}','${reviewer.id}','${fingerprintOf(label)}');`),
    pastIdentity: (person, reviewer, fingerprint) =>
      q(`select vmtest.past_identity('${person.id}','${reviewer.id}','${fingerprint}');`),
    post: (owner, kind, area) => q(`select vmtest.post('${owner.id}','${kind}','${area}');`),
  };
}

/** An Ozow purchase through the slot checkout and the website server's
 * settlement notice (as `service_role`, with synthetic Ozow ids); returns the
 * payment id. `kit` is updateCheckKit's result. */
export function ozowPurchase({ q, json, member, service }, owner, plan, slots) {
  const quoted = json(
    member(
      owner,
      `select api.start_slot_checkout('${plan.id}',${slots},${plan.cents * slots},true);`
    )
  );
  const lease = json(
    service(`select api.claim_checkout_request('${quoted.payment_id}','${owner.id}');`)
  );
  q(
    service(
      `select api.complete_checkout_request('${quoted.payment_id}','${owner.id}','${lease.claim_token}','req-${quoted.payment_id}','https://one.ozow.com/checkout/req-${quoted.payment_id}');`
    )
  );
  const ref = q(`select merchant_reference from private.payments where id='${quoted.payment_id}';`);
  const event = {
    payload_sha256: sha(`event-${quoted.payment_id}`),
    merchant_reference: ref,
    provider_request_id: `req-${quoted.payment_id}`,
    provider_transaction_id: `tx-${quoted.payment_id}`,
    status: "complete",
    amount_cents: plan.cents * slots,
    currency: "ZAR",
  };
  assert.equal(
    json(service(`select api.apply_provider_event($e$${JSON.stringify(event)}$e$::jsonb);`))
      .outcome,
    "completed"
  );
  return quoted.payment_id;
}

/**
 * Ozow's page opened for a pending payment, as the website's server does:
 * the claim (as `service_role`) and, when no request is attached yet, the
 * attached request with a synthetic Ozow id. Returns the claim's answer.
 */
export function ozowOpen({ q, json, service }, owner, paymentId) {
  const lease = json(service(`select api.claim_checkout_request('${paymentId}','${owner.id}');`));
  if (lease.checkout_url) return lease;
  q(
    service(
      `select api.complete_checkout_request('${paymentId}','${owner.id}','${lease.claim_token}','req-${paymentId}','https://one.ozow.com/checkout/req-${paymentId}');`
    )
  );
  return lease;
}

/** The payment opened at Ozow (ozowOpen) and its successful settlement
 * notice applied for the full amount; returns the notice's answer. */
export function ozowSettle(kit, owner, paymentId) {
  ozowOpen(kit, owner, paymentId);
  return kit.json(ozowNoticeSql(kit, paymentId));
}

/** The SQL (as `service_role`) of a payment's successful Ozow settlement
 * notice for the full amount, as the notice handler applies it. */
export function ozowNoticeSql({ json, service }, paymentId) {
  const row = json(
    `select jsonb_build_object('ref',merchant_reference,'amount',amount_cents) from private.payments where id='${paymentId}';`
  );
  const event = {
    payload_sha256: sha(`event-${paymentId}`),
    merchant_reference: row.ref,
    provider_request_id: `req-${paymentId}`,
    provider_transaction_id: `tx-${paymentId}`,
    status: "complete",
    amount_cents: Number(row.amount),
    currency: "ZAR",
  };
  return service(`select api.apply_provider_event($e$${JSON.stringify(event)}$e$::jsonb);`);
}

/** An SQL literal, or null. */
export const sqlValue = (value) =>
  value === null || value === undefined ? "null" : `'${String(value).replace(/'/g, "''")}'`;

/** internal.grant_house_slots as SQL; a person is named by their email. */
export const grantHouseSlotsSql = (recipient, slots, days, reason, approver) =>
  `select internal.grant_house_slots(${sqlValue(recipient?.email ?? recipient)},${slots ?? "null"},${days ?? "null"},${sqlValue(reason)},${sqlValue(approver?.email ?? approver)});`;

/**
 * The staff bank transfer commands as SQL (record, confirm, decline) for a
 * staff member, with every record argument overridable; the amount defaults to
 * the order total of the Individual slot. `today` is the South African date.
 */
export function bankTransferCommands({ json, staff }, today) {
  const recordSql = (who, input) => {
    const a = {
      email: null,
      term: 180,
      slots: 1,
      amount: null,
      reference: null,
      cleared: today,
      waiver: true,
      reason: "EFT cleared; customer agreed in writing",
      ...input,
    };
    const amount = a.amount ?? (a.term === 30 ? 6900 : a.term === 90 ? 20700 : 41400) * a.slots;
    const number = (value) => (value === null ? "null" : value);
    return staff(
      who,
      `select api.record_staff_invoice_payment(${sqlValue(a.email)},${number(a.term)},${number(a.slots)},${amount},${sqlValue(a.reference)},${sqlValue(a.cleared)},${number(a.waiver)},${sqlValue(a.reason)});`
    );
  };
  const confirmSql = (who, id) => staff(who, `select api.confirm_staff_invoice_payment('${id}');`);
  const declineSql = (who, id, reason = "The bank shows no such transfer") =>
    staff(who, `select api.decline_staff_invoice_payment('${id}',${sqlValue(reason)});`);
  return {
    recordSql,
    record: (who, input) => json(recordSql(who, input)),
    confirmSql,
    confirm: (who, id) => json(confirmSql(who, id)),
    declineSql,
  };
}

/** A separate psql session in the container (for races), and one started after a delay. */
export function psqlSessions(database) {
  const session = (sql) =>
    new Promise((resolve) => {
      const child = spawn(
        "docker",
        [
          "exec",
          "-i",
          database.name,
          "psql",
          "-X",
          "-q",
          "-A",
          "-t",
          "-v",
          "ON_ERROR_STOP=1",
          "-U",
          "postgres",
          "-d",
          "postgres",
        ],
        { windowsHide: true }
      );
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
      child.stdin.end(`\\set VERBOSITY verbose\n${sql}`);
    });
  const sessionAfter = (ms, sql) =>
    new Promise((resolve) => setTimeout(resolve, ms)).then(() => session(sql));
  return { session, sessionAfter };
}

/**
 * The common start of an update's checks: the reviewed bodies are in place,
 * the read-only preflight (and its refusals), then apply -> rollback -> apply.
 * `bodies` maps each replaced signature to [reviewed md5, applied md5].
 */
export async function checkBodiesPreflightAndApply(
  kit,
  database,
  check,
  { label, bodies, notApplied, applied, rows }
) {
  await check("before the update: the reviewed bodies", () => {
    for (const [signature, [reviewed]] of Object.entries(bodies))
      assert.equal(functionBodyMd5(kit, signature), reviewed, signature);
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label,
    signatures: Object.keys(bodies),
    notApplied,
    rows,
  });
  await applyAndProveRollback(kit, database, check, { label, applied, notApplied });
}

/**
 * Applies the update, then checks (as the named check "apply, roll back and
 * apply again are clean") that it changed the schema, that the preflight is
 * one summary row matching `applied`, and that the rollback and two re-applies
 * return the fingerprint to the same values.
 */
export async function applyAndProveRollback(kit, database, check, { label, applied, notApplied }) {
  const before = kit.fingerprint();
  applySteps(database, [kit.step]);
  const after = kit.fingerprint();
  await check("apply, roll back and apply again are clean", () => {
    assert.notEqual(after, before);
    assert.deepEqual(
      kit.preflight().map((r) => r[0]),
      ["summary"]
    );
    assert.match(kit.preflight()[0][1], applied);
    assertRollbackAndReapply(kit, database, { before, after, label, notApplied });
  });
  return { before, after };
}

/**
 * Rolls the update back (the schema returns to `before`, `notApplied` matches
 * the preflight summary), applies it again and once more (both `after`).
 */
function assertRollbackAndReapply(kit, database, { before, after, label, notApplied }) {
  applySteps(database, [{ label: `${label} rollback`, sql: kit.rollbackSql }]);
  assert.equal(kit.fingerprint(), before, "the rollback leaves the pre-update schema");
  assert.match(kit.preflight()[0][1], notApplied);
  applySteps(database, [kit.step]);
  assert.equal(kit.fingerprint(), after, "re-applying gives the same schema");
  applySteps(database, [kit.step]);
  assert.equal(kit.fingerprint(), after, "a repeated run changes nothing");
}

/** Two admins, each with an ID review accepted by the other (`<label>-admin`, `<label>-admin2`). */
export function twoAdmins(world, label) {
  const admin = world.staffUser(`${label}-admin`, "admin");
  const admin2 = world.staffUser(`${label}-admin2`, "admin");
  world.review(admin, admin2, `${label}-admin`);
  world.review(admin2, admin, `${label}-admin2`);
  return { admin, admin2 };
}

/**
 * Runs the behaviour checks of `update` in a fresh lint container: replays
 * every update before it, creates the payment world and two admins (see
 * twoAdmins), and awaits `body` with { database, check, current, kit, world,
 * admin, admin2 }. On a failure it prints "FAIL <check>" and rethrows; the
 * container is always stopped. On success it prints "<title> checks passed: n
 * in s s.". With `companions: false` (an update without preflight and rollback
 * companion files) `kit` is the replay (`step`, `steps`) and sqlHelpers only.
 * With `pgCron: true` the database loads pg_cron, as Supabase does.
 */
export async function runTwoAdminUpdateCheck(
  { update, label, title, companions = true, pgCron = false },
  body
) {
  const started = Date.now();
  const { check, current, passed } = createChecks();
  const database = await startLintDatabase({ log: (line) => console.log(line), pgCron });
  try {
    const kit = companions
      ? updateCheckKit(database, update, current)
      : { ...applyStepsBefore(database, update), ...sqlHelpers(database, current) };
    const world = createPaymentWorld(kit);
    await body({ database, check, current, kit, world, ...twoAdmins(world, label) });
  } catch (error) {
    console.error(`FAIL ${current()}`);
    throw error;
  } finally {
    database.stop();
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${title} checks passed: ${passed.length} in ${seconds} s.`);
}

/** The Multi-listing package terms (20261114154823_slot_packages.sql). */
const K30 = { id: "5b0f4c1e-2a7d-4c43-9b51-7e0d3f6a9c11", cents: 10000 };

/**
 * A running Multi-listing package of `slots` places for `owner`: the package
 * checkout and a synthetic Ozow settlement notice, as the website's server
 * does. Packages must be on sale.
 */
export function buyPackage(kit, owner, slots) {
  const quoted = kit.json(
    kit.member(
      owner,
      `select api.start_package_checkout('${K30.id}',${slots},${K30.cents * slots},true);`
    )
  );
  assert.equal(ozowSettle(kit, owner, quoted.payment_id).fulfillment_status, "fulfilled");
}

/**
 * Checks that the update's replaced functions have their new bodies (`bodies`
 * maps a signature to [reviewed md5, applied md5]) and that only the service
 * role may run each of `commands`.
 */
export function assertAppliedServiceCommands(kit, bodies, commands) {
  const { q } = kit;
  for (const [signature, [, applied]] of Object.entries(bodies))
    assert.equal(functionBodyMd5(kit, signature), applied, signature);
  for (const command of commands) {
    for (const role of ["anon", "authenticated"])
      assert.equal(
        q(`select has_function_privilege('${role}','${command}','execute');`),
        "f",
        `${role} ${command}`
      );
    assert.equal(q(`select has_function_privilege('service_role','${command}','execute');`), "t");
  }
}

/** The md5 of a function's body as the update preconditions compute it, or 'missing'. */
export const functionBodyMd5 = ({ q }, signature) =>
  q(
    `select coalesce((select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure('${signature}')),'missing');`
  );

/**
 * Before the update: the preflight prints one read-only summary row saying the
 * update is not applied, and an early rollback and a drifted body are refused.
 */
export async function checkPreflightBeforeApply(
  kit,
  database,
  check,
  { label, signatures, notApplied, rows }
) {
  await check(
    "preflight: one read-only summary row before the update; early rollback and drift refused",
    () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.equal(summary[0], "summary");
      assert.match(summary[1], notApplied);
      assertReadOnlyPreflight(database, kit.preflightSql);
      assertDriftRefused(kit, { label, signatures, rows });
    }
  );
}

/**
 * A premature rollback is refused, and so is the update while any of
 * `signatures` has a drifted body: the preflight then reads "<label>:
 * unexpected state" with `rows` rows, the second naming the function. Each
 * body is put back; the schema fingerprint is unchanged.
 */
export function assertDriftRefused(kit, { label, signatures, rows: expected }) {
  const { q, fails, fingerprint, preflight } = kit;
  const before = fingerprint();
  assert.match(fails(kit.rollbackSql, "55000"), /rollback precondition/);
  assert.equal(fingerprint(), before);
  for (const signature of signatures) {
    const live = q(`select pg_get_functiondef('${signature}'::regprocedure);`);
    q(
      `do $$begin execute replace(pg_get_functiondef('${signature}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
    );
    const rows = preflight();
    assert.equal(rows.length, expected, JSON.stringify(rows));
    assert.ok(rows[0][1].startsWith(`${label}: unexpected state;`), rows[0][1]);
    assert.ok(rows[1][1].startsWith(`${signature} is neither the reviewed body`), rows[1][1]);
    const refusal = fails(kit.step.sql, "55000");
    assert.ok(refusal.includes(`${label} precondition`), refusal);
    q(`${live};`);
  }
  assert.equal(fingerprint(), before);
}

/**
 * Posting helpers shared by the slot behaviour checks: a post's row (without
 * its description), a draft Market listing (needs vmtest.draft), submitting it
 * as its owner, which entitlement funds it, a reviewer's claim and approval,
 * and the owner's free first post records.
 */
export function postReviewHelpers({ q, json, member, staff, count }) {
  const row = (id) =>
    json(`select to_jsonb(p)-'description' from private.posts p where p.id='${id}';`);
  return {
    row,
    draft: (owner) => q(`select vmtest.draft('${owner.id}');`),
    submitSql: (owner, id) => member(owner, `select api.submit_post('${id}',${row(id).revision});`),
    fundedBy: (id) =>
      q(
        `select coalesce((select entitlement_id::text from private.post_activations where post_id='${id}' and released_at is null),'');`
      ),
    approveSql: (who, id) => {
      const lease = json(staff(who, `select api.claim_queue_item('post','${id}');`));
      return staff(
        who,
        `select api.moderate_post(p_post_id=>'${id}',p_expected_revision=>${row(id).revision},p_decision=>'approve',
        p_reason=>null,p_claim_generation=>'${lease.claim_generation}',p_claim_nonce=>'${lease.claim_nonce}');`
      );
    },
    freeFirstPost: (person) => ({
      requests: count(`private.intro_trial_requests where owner_id='${person.id}'`),
      identities: count(`private.trial_identities where owner_id='${person.id}'`),
      trials: count(`private.entitlements where owner_id='${person.id}' and source='intro_trial'`),
    }),
  };
}
