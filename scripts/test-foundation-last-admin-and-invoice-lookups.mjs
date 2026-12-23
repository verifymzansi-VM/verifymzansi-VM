#!/usr/bin/env node
// Behaviour checks for 20261223093000_last_admin_rule_and_invoice_lookups.sql:
// an admin role ends only while another admin remains who can work, and each
// answered invoice customer lookup leaves one record.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. Shows both rules
// missing before the update, checks the read-only preflight, a premature
// rollback and a drifted body, proves apply -> rollback -> apply, then checks:
// another admin who is suspended, closed or without a verified authenticator
// app does not count; one who can work does; two admin roles ending at the same
// moment, directly and through the production role commands; and who gets a
// lookup recorded.
//
//   node --import tsx scripts/test-foundation-last-admin-and-invoice-lookups.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  functionBodyMd5,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261223093000_last_admin_rule_and_invoice_lookups.sql";
const GUARD = "internal.staff_last_admin_guard()";
const LOOKUP = "internal.get_staff_invoice_customer(text)";
const BODIES = {
  [GUARD]: ["437810f4331f32eccdd5a22b5231ba1a", "93dda2731023d0d049e9d028b9481a55"],
  [LOOKUP]: ["6a57d5ad1c9ab0ff8cd97c991afd38b7", "02bf833c18fd5c05cfa621ff54503242"],
};
const LABEL = "last admin rule and invoice lookups";
const COUNTS = "active admins: \\d+; admins who can work: \\d+";
const LAST_ADMIN = /the last active administrator cannot be removed/;

const SETUP = { update: UPDATE, label: "lastadmin", title: "Last admin rule and invoice lookups" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin, admin2 } = run;
  const { q, json, fails, member, staff, service, count } = kit;
  const { session } = psqlSessions(database);
  q("create table vmtest.gate(name text);");
  const until = async (name, condition) => {
    for (let i = 0; i < 100; i++) {
      if (
        q(
          `select exists(select 1 from pg_stat_activity where application_name='${name}' and ${condition});`
        ) === "t"
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`${name} did not reach: ${condition}`);
  };
  /**
   * Runs `first` in a transaction that stays open until `second`, in another
   * session, waits for a lock (`waits`) or has finished; returns both results.
   */
  const race = async (first, second, waits = true) => {
    const id = randomUUID().slice(0, 8);
    const holding =
      session(`begin;\nset local application_name='first-${id}';\n${first}\nreset role;
      do $$begin for i in 1..3000 loop exit when exists(select 1 from vmtest.gate where name='${id}'); perform pg_sleep(0.01); end loop; end$$;\ncommit;`);
    await until(`first-${id}`, "query like '%do $$begin for i%'");
    const other = session(`set application_name='second-${id}';\n${second}`);
    if (waits) await until(`second-${id}`, "wait_event_type='Lock'");
    else await other;
    q(`insert into vmtest.gate(name) values('${id}');`);
    return Promise.all([holding, other]);
  };
  const asOwner = (sql) =>
    q(`set session_replication_role=replica;\n${sql}\nset session_replication_role=origin;`);
  const role = (who) =>
    q(
      `select coalesce((select role from private.staff_roles where user_id='${who.id}' and revoked_at is null),'member');`
    );
  const endRoleSql = (who) =>
    `update private.staff_roles set revoked_at=now(),revoked_by='${who.id}' where user_id='${who.id}' and revoked_at is null;`;

  const admin3 = world.staffUser("lastadmin-admin3", "admin");
  world.review(admin3, admin, "lastadmin-admin3");
  const governor = world.staffUser("lastadmin-governor", "governor");
  const moderator = world.staffUser("lastadmin-moderator", "moderator");
  const customer = world.verified("lastadmin-customer", admin);
  const admins = [admin, admin2, admin3];

  /** Exactly these people are active admins, each able to work. */
  const onlyAdmins = (...people) => {
    const ids = admins.map((a) => `'${a.id}'`).join(",");
    asOwner(`delete from private.frontend_account_restrictions where account_id in (${ids});
      delete from private.account_closures where user_id in (${ids});
      update auth.users set banned_until=null where id in (${ids});
      delete from auth.mfa_factors where user_id in (${ids});
      insert into auth.mfa_factors(user_id,factor_type,status) select unnest(array[${ids}]::uuid[]),'totp','verified';
      delete from private.staff_roles where user_id in (${ids});`);
    for (const who of people)
      q(`insert into private.staff_roles(user_id,role) values('${who.id}','admin');`);
    assert.equal(
      count("private.staff_roles where role='admin' and revoked_at is null"),
      people.length
    );
  };
  const suspend = (who) =>
    asOwner(`insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at,ends_at)
      values('${randomUUID()}','${who.id}','suspension','Synthetic suspension for a check',true,now(),now()+interval '1 day');`);
  const factor = (who, set) =>
    q(`update auth.mfa_factors set ${set} where user_id='${who.id}' and factor_type='totp';`);
  const activeAdmins = () => count("private.staff_roles where role='admin' and revoked_at is null");

  const lookupSql = (email) => `select api.get_staff_invoice_customer('${email}');`;
  const lookups = () => count("private.staff_account_lookups");

  // ------------------------------------------------------------ before
  await check("before the update: an admin who cannot work counts, races pass", async () => {
    onlyAdmins(admin, admin2);
    suspend(admin2);
    q(endRoleSql(admin));
    onlyAdmins(admin, admin2);
    q(`delete from auth.mfa_factors where user_id='${admin2.id}';`);
    q(endRoleSql(admin));
    onlyAdmins(admin, admin2);
    const results = await race(endRoleSql(admin), endRoleSql(admin2), false);
    assert.deepEqual(
      results.map((r) => r.status),
      [0, 0]
    );
    assert.equal(activeAdmins(), 0);
    onlyAdmins(admin, admin2);
  });
  const answerBefore = json(staff(admin, lookupSql(customer.email)));
  await check("before the update: a lookup leaves no record", () => {
    assert.equal(lookups(), 0);
  });
  const signatures = ["api.get_staff_invoice_customer(text)", LOOKUP, GUARD];
  const grantsBefore = executeGrants(json, signatures);

  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: new RegExp(`^${LABEL}: update not applied; ${COUNTS}$`),
    applied: new RegExp(`^${LABEL}: already applied; ${COUNTS}$`),
    rows: 2,
  });

  // ------------------------------------------------- last-admin rule
  await check("the preflight counts the admins who can work", () => {
    onlyAdmins(admin, admin2, admin3);
    suspend(admin2);
    factor(admin3, "status='unverified'");
    assert.match(kit.preflight()[0][1], /active admins: 3; admins who can work: 1$/);
  });

  await check("another admin who cannot work does not count", () => {
    const states = {
      suspended: () => suspend(admin2),
      "sign-in blocked": () =>
        q(`update auth.users set banned_until=now()+interval '1 day' where id='${admin2.id}';`),
      closed: () =>
        asOwner(`insert into private.account_closures(user_id,closed_at,evidence_delete_after)
          values('${admin2.id}',now(),now()+interval '90 days');`),
      "no authenticator": () => q(`delete from auth.mfa_factors where user_id='${admin2.id}';`),
      "unverified authenticator": () => factor(admin2, "status='unverified'"),
      "another kind of factor": () => factor(admin2, "factor_type='phone'"),
    };
    for (const [name, apply] of Object.entries(states)) {
      onlyAdmins(admin, admin2);
      apply();
      fails(endRoleSql(admin), "23514", LAST_ADMIN);
      fails(
        `update private.staff_roles set role='governor' where user_id='${admin.id}' and revoked_at is null;`,
        "23514",
        LAST_ADMIN
      );
      assert.equal(role(admin), "admin", name);
      // The admin who cannot work may still lose the role.
      q(endRoleSql(admin2));
      assert.equal(role(admin2), "member", name);
    }
  });

  await check("another admin who can work counts; the last one stays", () => {
    onlyAdmins(admin, admin2);
    q(endRoleSql(admin));
    assert.equal(role(admin), "member");
    fails(endRoleSql(admin2), "23514", LAST_ADMIN);
    onlyAdmins(admin, admin2);
    q(
      `update private.staff_roles set role='governor' where user_id='${admin.id}' and revoked_at is null;`
    );
    assert.equal(role(admin), "governor");
    // One statement for both admins is refused as a whole.
    onlyAdmins(admin, admin2);
    fails(
      `update private.staff_roles set revoked_at=now(),revoked_by=user_id where role='admin' and revoked_at is null;`,
      "23514",
      LAST_ADMIN
    );
    assert.equal(activeAdmins(), 2);
  });

  await check("changes that end no admin role are not checked", () => {
    onlyAdmins(admin);
    q(`delete from auth.mfa_factors where user_id='${admin.id}';`);
    q(
      `update private.staff_roles set frontend_mfa_not_before=now() where user_id='${admin.id}' and revoked_at is null;`
    );
    const leaving = world.staffUser("lastadmin-leaving", "moderator");
    q(endRoleSql(leaving));
    assert.equal(role(leaving), "member");
  });

  await check("two admin roles ending at the same moment: one stays", async () => {
    onlyAdmins(admin, admin2);
    const [first, second] = await race(endRoleSql(admin), endRoleSql(admin2));
    assert.equal(first.status, 0, first.stderr);
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /23514/);
    assert.match(second.stderr, LAST_ADMIN);
    assert.equal(role(admin2), "admin");
    assert.equal(activeAdmins(), 1);
  });

  await check("an admin role ends only in a read committed transaction", () => {
    onlyAdmins(admin, admin2);
    for (const level of ["repeatable read", "serializable"])
      fails(`begin isolation level ${level};\n${endRoleSql(admin)}\ncommit;`, "55000");
    assert.equal(activeAdmins(), 2);
  });

  const propose = (who, target, to = "member") =>
    json(
      staff(
        who,
        `select api.propose_frontend_staff_role('${target.email}','${to}','Synthetic staff role change');`
      )
    );
  const approveSql = (who, id) =>
    staff(who, `select api.review_frontend_staff_role('${id}','approve',1,null);`);

  await check("the role commands still end an admin role", () => {
    onlyAdmins(admin, admin2, admin3);
    fails(
      staff(
        admin,
        `select api.propose_frontend_staff_role('${admin.email}','member','Synthetic staff role change');`
      ),
      "42501",
      /cannot change their own role/
    );
    const proposal = propose(admin, admin3);
    assert.equal(proposal.status, "proposed");
    assert.equal(json(approveSql(admin2, proposal.id)).status, "applied");
    assert.equal(role(admin3), "member");
    // An admin still lowers a governor at once.
    const lowered = world.staffUser("lastadmin-lowered", "governor");
    assert.equal(propose(admin, lowered).status, "applied");
  });

  await check("a suspended admin's role can be ended through the role commands", () => {
    onlyAdmins(admin, admin2, admin3);
    suspend(admin3);
    const proposal = propose(admin, admin3);
    // Neither the suspended admin nor other staff can decide it.
    for (const who of [admin3, governor, moderator]) fails(approveSql(who, proposal.id), "42501");
    assert.equal(json(approveSql(admin2, proposal.id)).status, "applied");
    assert.equal(role(admin3), "member");
  });

  await check("two admins approving each other's removal at once: one applies", async () => {
    onlyAdmins(admin, admin2, admin3);
    const endsAdmin = propose(admin3, admin);
    const endsAdmin2 = propose(admin3, admin2);
    const [first, second] = await race(
      approveSql(admin2, endsAdmin.id),
      approveSql(admin, endsAdmin2.id)
    );
    assert.equal(first.status, 0, first.stderr);
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /42501/);
    assert.equal(role(admin), "member");
    assert.equal(role(admin2), "admin");
  });

  await check("no API role can change staff roles directly", () => {
    onlyAdmins(admin, admin2);
    fails(staff(admin, endRoleSql(admin2)), "42501");
    fails(service(endRoleSql(admin2)), "42501");
  });

  // ------------------------------------------- invoice customer lookups
  await check("each answered lookup is recorded once, without the email", () => {
    onlyAdmins(admin, admin2);
    const before = lookups();
    assert.deepEqual(json(staff(admin, lookupSql(customer.email.toUpperCase()))), answerBefore);
    assert.equal(lookups(), before + 1);
    const row = json(
      "select to_jsonb(l) from private.staff_account_lookups l order by l.looked_up_at desc limit 1;"
    );
    assert.deepEqual(Object.keys(row).sort(), ["account_id", "id", "looked_up_at", "staff_id"]);
    assert.equal(row.staff_id, admin.id);
    assert.equal(row.account_id, customer.id);
    q(staff(admin2, lookupSql(customer.email)));
    assert.equal(count(`private.staff_account_lookups where staff_id='${admin2.id}'`), 1);
    // The staff audit log lists it, as it lists an account search.
    const page = json(
      staff(
        admin2,
        `select api.get_frontend_staff_audit_page('{"action":"account_looked_up"}'::jsonb);`
      )
    );
    assert.equal(page.items.length, before + 2);
    assert.ok(!JSON.stringify(page).includes(customer.email));
  });

  await check("a refused lookup or an unknown email is not recorded", () => {
    const before = lookups();
    fails(staff(admin, lookupSql("nobody@example.invalid")), "PT404");
    fails(staff(admin, "select api.get_staff_invoice_customer(null);"), "22023");
    fails(staff(admin, lookupSql(admin.email)), "42501");
    // An authenticator code older than 15 minutes.
    const old = Math.floor(Date.now() / 1000) - 16 * 60;
    fails(staff(admin, lookupSql(customer.email), old), "42501");
    for (const who of [governor, moderator]) fails(staff(who, lookupSql(customer.email)), "42501");
    fails(member(customer, lookupSql(customer.email)), "42501");
    for (const name of ["anon", "service_role"])
      fails(kit.asRole(name, lookupSql(customer.email)), "42501");
    suspend(admin2);
    fails(staff(admin2, lookupSql(customer.email)), "42501");
    assert.equal(lookups(), before);
  });

  await check("permissions are unchanged", () => {
    assert.deepEqual(executeGrants(json, signatures), grantsBefore);
    assert.deepEqual(grantsBefore[LOOKUP], {
      anon: false,
      authenticated: true,
      service_role: false,
    });
    assert.deepEqual(grantsBefore[GUARD], {
      anon: false,
      authenticated: false,
      service_role: false,
    });
  });

  const later = kit.steps.slice(kit.index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep both functions", () => {
      for (const [signature, [, applied]] of Object.entries(BODIES))
        assert.equal(functionBodyMd5(kit, signature), applied, signature);
    });
  }
});
