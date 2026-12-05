#!/usr/bin/env node
// Behaviour checks for 20261205172924_session_limits_and_member_second_step.sql
// (launch checklist item 53): sessions end 90 days after sign-in or after 30
// days unused, and the member checks ask for a second sign-in step.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks (members and
// staff written directly as the database owner). Before the update an
// organisation administrator without an authenticator app and a member with
// one at aal1 both pass; the update refuses a drifted body, applies, and
// applies again unchanged. Then: a plain member passes at aal1; an enrolled
// member needs aal2 in the token and in the session row; organisation
// administrators and holders of a live business sticker (not an expired or
// withdrawn one) must set up an authenticator app, at every one of the four
// member checks and internal.organisation_actor; staff rules are unchanged; the
// retention job ends old and unused sessions with their refresh tokens.
//
//   node scripts/test-foundation-member-second-step.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  applyStepsBefore,
  createChecks,
  executeGrants,
  sqlHelpers,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./lib/foundation-sql-lint.mjs";
import { createPaymentWorld, functionBodyMd5 } from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261205172924_session_limits_and_member_second_step.sql";
const GATES = [
  "price_draft_actor",
  "consent_actor",
  "account_closing_actor",
  "frontend_self_review_actor",
];
const SETUP = "second sign-in step setup required";
const CODE = "second sign-in step required";

const started = Date.now();
const { check, current, passed } = createChecks();
const database = await startLintDatabase({ log: (line) => console.log(line) });
try {
  const { step } = applyStepsBefore(database, UPDATE);
  const kit = sqlHelpers(database, current);
  const { q, json, fails, as, claims } = kit;
  const world = createPaymentWorld(kit);
  // What each member check (and organisation_actor for `org`) answers for the
  // calling session: "ok" or the refusal's message and reason.
  q(`create function vmtest.gates(p_org uuid) returns jsonb language plpgsql security definer
      set search_path to pg_catalog as $$
    declare r jsonb:='{}'; g text; msg text; reason text; begin
      foreach g in array array['${GATES.join("','")}','organisation_actor'] loop
        begin
          if g='organisation_actor' then perform internal.organisation_actor(p_org);
          else execute format('select internal.%I()',g); end if;
          r:=r||jsonb_build_object(g,'ok');
        exception when others then
          get stacked diagnostics msg=message_text, reason=pg_exception_detail;
          r:=r||jsonb_build_object(g,msg||coalesce(' ['||nullif(reason,'')||']',''));
        end;
      end loop;
      return r;
    end$$;
    grant usage on schema vmtest to authenticated;
    grant execute on function vmtest.gates(uuid) to authenticated;`);
  const reviewer = world.staffUser("secondstep-reviewer", "admin");
  const org = randomUUID();
  q(`set session_replication_role=replica;
    insert into private.organisations(id,name,slug,created_by)
      values('${org}','Second step fixture','second-step-fixture','${reviewer.id}');
    set session_replication_role=origin;`);

  // Session claims: aal1 (a password only) or aal2 (the authenticator step too).
  const session =
    (who, aal = "aal1") =>
    (sql) =>
      as(
        {
          ...claims(who),
          aal,
          amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }],
        },
        sql
      );
  const gates = (who, aal) => json(session(who, aal)(`select vmtest.gates('${org}');`));
  const raise = (who) => q(`update auth.sessions set aal='aal2' where id='${who.session}';`);
  const addApp = (who, status = "verified") =>
    q(
      `insert into auth.mfa_factors(user_id,factor_type,status) values('${who.id}','totp','${status}');`
    );
  const makeAdmin = (who) =>
    q(`set session_replication_role=replica;
      insert into private.organisation_admins(organisation_id,account_id,role,added_by) values('${org}','${who.id}','admin','${reviewer.id}');
      set session_replication_role=origin;`);
  // A business check of `who` as staff leave it (status, expiry, withdrawal).
  const sticker = (who, { status = "approved", expiresIn = "30 days", revoked = false } = {}) => {
    const id = randomUUID();
    q(`set session_replication_role=replica;
      insert into private.frontend_business_checks(id,business_id,owner_id,kind,status,decided_at,expires_at,revoked_at)
        values('${id}','${randomUUID()}','${who.id}','cipc','${status}',now()-interval '60 days',
          ${status === "approved" ? `now()+interval '${expiresIn}'` : "null"},${revoked ? "now()" : "null"});
      set session_replication_role=origin;`);
    return id;
  };
  const context = (who, aal) =>
    session(who, aal)("select api.get_my_account_context()->>'account_id';");
  const allOk = Object.fromEntries(GATES.map((g) => [g, "ok"]));
  const refusedAll = (message, reason, orgAnswer) => ({
    ...Object.fromEntries(GATES.map((g) => [g, `${message} [${reason}]`])),
    organisation_actor: orgAnswer ?? `${message} [${reason}]`,
  });
  const withOrg = (answers, orgAnswer) => ({ ...answers, organisation_actor: orgAnswer });

  // ------------------------------------------------------------ before
  const earlyAdmin = world.verified("secondstep-early-admin", reviewer);
  makeAdmin(earlyAdmin);
  const earlyApp = world.user("secondstep-early-app");
  addApp(earlyApp);
  await check(
    "before the update: an admin without an app and a member with one pass at aal1",
    () => {
      assert.equal(q(context(earlyAdmin)), earlyAdmin.id);
      assert.equal(q(context(earlyApp)), earlyApp.id);
    }
  );
  await check("a drifted member check is refused", () => {
    q(`alter function internal.consent_actor() rename to consent_actor_kept;
      create function internal.consent_actor() returns uuid language sql as $$ select auth.uid() $$;`);
    const result = database.psql(step.sql, [
      "-A",
      "-t",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "VERBOSITY=verbose",
    ]);
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /55000: member second step precondition: internal\.consent_actor\(\)/
    );
    q(
      `drop function internal.consent_actor(); alter function internal.consent_actor_kept() rename to consent_actor;`
    );
  });

  // ------------------------------------------------------------- apply
  applySteps(database, [step]);
  const applied = Object.fromEntries(
    [...GATES.map((g) => `internal.${g}()`), "internal.retention_operations(integer)"].map((s) => [
      s,
      functionBodyMd5(kit, s),
    ])
  );
  await check("the update applies again unchanged; the new rule is no API role's", () => {
    applySteps(database, [step]);
    for (const [signature, md5] of Object.entries(applied))
      assert.equal(functionBodyMd5(kit, signature), md5, signature);
    assert.deepEqual(executeGrants(json, ["internal.member_second_step(uuid,jsonb)"]), {
      "internal.member_second_step(uuid,jsonb)": {
        anon: false,
        authenticated: false,
        service_role: false,
      },
    });
  });

  // ------------------------------------------------------------- after
  await check("a plain member passes at aal1; an unverified app changes nothing", () => {
    const plain = world.user("secondstep-plain");
    assert.deepEqual(gates(plain), withOrg(allOk, "organisation administrator required"));
    assert.equal(q(context(plain)), plain.id);
    addApp(plain, "unverified");
    assert.equal(q(context(plain)), plain.id);
  });

  await check("a member with an authenticator app needs aal2 in the token and the session", () => {
    const enrolled = world.user("secondstep-enrolled");
    addApp(enrolled);
    assert.deepEqual(gates(enrolled), refusedAll(CODE, "second_step_required"));
    fails(context(enrolled), "42501", /second sign-in step required/);
    // A token claiming aal2 for a session that never took the step.
    assert.deepEqual(gates(enrolled, "aal2"), refusedAll(CODE, "second_step_required"));
    // A session that took the step, used with an aal1 token.
    raise(enrolled);
    assert.deepEqual(gates(enrolled), refusedAll(CODE, "second_step_required"));
    assert.deepEqual(
      gates(enrolled, "aal2"),
      withOrg(allOk, "organisation administrator required")
    );
    assert.equal(q(context(enrolled, "aal2")), enrolled.id);
  });

  await check("another account's aal2 session never passes", () => {
    const owner = world.user("secondstep-owner");
    addApp(owner);
    const other = world.user("secondstep-other");
    addApp(other);
    raise(other);
    // The owner's account with the other person's raised session id.
    const borrowed = { ...owner, session: other.session };
    fails(
      session(borrowed, "aal2")("select api.get_my_account_context();"),
      "42501",
      /live session required/
    );
  });

  await check("an organisation administrator must set up an app at every member check", () => {
    const admin = world.verified("secondstep-admin", reviewer);
    makeAdmin(admin);
    assert.deepEqual(gates(admin), refusedAll(SETUP, "second_step_setup_required"));
    assert.deepEqual(gates(admin, "aal2"), refusedAll(SETUP, "second_step_setup_required"));
    fails(context(admin), "42501", /second sign-in step setup required/);
    const detail = fails(context(admin), "42501");
    assert.match(detail, /DETAIL:\s+second_step_setup_required/);
    // With an app: the code step, then everything (organisation_actor too).
    addApp(admin);
    assert.deepEqual(gates(admin), refusedAll(CODE, "second_step_required"));
    raise(admin);
    assert.deepEqual(gates(admin, "aal2"), withOrg(allOk, "ok"));
  });

  await check(
    "a live business sticker requires an app; an expired or withdrawn one does not",
    () => {
      const live = world.user("secondstep-sticker");
      sticker(live);
      assert.deepEqual(
        gates(live),
        refusedAll(SETUP, "second_step_setup_required", `${SETUP} [second_step_setup_required]`)
      );
      fails(context(live), "42501", /second sign-in step setup required/);
      const expired = world.user("secondstep-expired");
      const expiredId = sticker(expired);
      q(`set session_replication_role=replica;
      update private.frontend_business_checks set decided_at=now()-interval '400 days',expires_at=now()-interval '1 day' where id='${expiredId}';
      set session_replication_role=origin;`);
      assert.equal(q(context(expired)), expired.id);
      const withdrawn = world.user("secondstep-withdrawn");
      sticker(withdrawn, { status: "withdrawn", revoked: true });
      assert.equal(q(context(withdrawn)), withdrawn.id);
      const waiting = world.user("secondstep-waiting");
      q(`set session_replication_role=replica;
      insert into private.frontend_business_checks(id,business_id,owner_id,kind,status)
        values('${randomUUID()}','${randomUUID()}','${waiting.id}','cipc','pending');
      set session_replication_role=origin;`);
      assert.equal(q(context(waiting)), waiting.id);
    }
  );

  await check(
    "staff rules are unchanged; a staff session without the step stops at the member checks",
    () => {
      const moderator = world.staffUser("secondstep-moderator", "moderator");
      const capability = q(
        `select capability from private.staff_capabilities where role='moderator' and not requires_recent_mfa order by capability limit 1;`
      );
      assert.equal(
        q(kit.staff(moderator, `select internal.staff_actor('${capability}')='${moderator.id}';`)),
        "t"
      );
      fails(
        session(moderator)(`select internal.staff_actor('${capability}');`),
        "42501",
        /staff session with second factor required/
      );
      // The fixture raised the session row; an aal1 token still needs the step.
      fails(context(moderator), "42501", /second sign-in step required/);
      assert.equal(
        q(kit.staff(moderator, "select api.get_my_account_context()->'staff'->>'can_access';")),
        "true"
      );
    }
  );

  await check(
    "the retention job ends sessions after 90 days or 30 unused days, with their refresh tokens",
    () => {
      q(
        `create table if not exists auth.refresh_tokens (id bigint primary key, user_id varchar(255), session_id uuid);`
      );
      const member = world.user("secondstep-sweep");
      const ages = {
        // signed in 91 days ago, used yesterday
        old: "created_at=now()-interval '91 days',updated_at=now()-interval '1 day',refreshed_at=(now()-interval '1 day') at time zone 'UTC'",
        // signed in 40 days ago, last refreshed 31 days ago
        idle: "created_at=now()-interval '40 days',updated_at=now()-interval '31 days',refreshed_at=(now()-interval '31 days') at time zone 'UTC'",
        // signed in 40 days ago, updated long ago but refreshed today
        refreshed:
          "created_at=now()-interval '40 days',updated_at=now()-interval '35 days',refreshed_at=now() at time zone 'UTC'",
        // signed in 89 days ago, refreshed today
        recent:
          "created_at=now()-interval '89 days',updated_at=now(),refreshed_at=now() at time zone 'UTC'",
        // signed in 20 days ago, never refreshed
        fresh: "created_at=now()-interval '20 days',updated_at=null,refreshed_at=null",
      };
      const ids = {};
      for (const [name, set] of Object.entries(ages)) {
        ids[name] = name === "fresh" ? member.session : randomUUID();
        if (name !== "fresh")
          q(
            `insert into auth.sessions(id,user_id,aal) values('${ids[name]}','${member.id}','aal1');`
          );
        q(`update auth.sessions set ${set} where id='${ids[name]}';
        insert into auth.refresh_tokens(id,user_id,session_id)
          select coalesce(max(id),0)+1,'${member.id}','${ids[name]}' from auth.refresh_tokens;`);
      }
      // Other fixtures' sessions are all fresh: only these two end.
      const result = json("select internal.retention_operations(1000);");
      assert.equal(result.auth_sessions, 2);
      const left = (table, column) =>
        q(
          `select string_agg(${column}::text,',' order by ${column}::text) from ${table} where ${column} in(${Object.values(
            ids
          )
            .map((id) => `'${id}'`)
            .join(",")});`
        );
      const kept = [ids.refreshed, ids.recent, ids.fresh].sort().join(",");
      assert.equal(left("auth.sessions", "id"), kept);
      assert.equal(left("auth.refresh_tokens", "session_id"), kept);
      // The ended session is refused at once.
      fails(context({ ...member, session: ids.idle }), "42501", /live session required/);
      assert.equal(q(context(member)), member.id);
      // Batched by p_limit, counted in the result.
      for (const name of ["old", "idle"]) {
        q(`insert into auth.sessions(id,user_id,aal) values('${ids[name]}','${member.id}','aal1');
        update auth.sessions set ${ages[name]} where id='${ids[name]}';`);
      }
      assert.equal(json("select internal.retention_operations(1);").auth_sessions, 1);
      assert.equal(json("select internal.retention_operations(1);").auth_sessions, 1);
      assert.equal(json("select internal.retention_operations(1);").auth_sessions, 0);
    }
  );
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Member second step checks passed: ${passed.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
