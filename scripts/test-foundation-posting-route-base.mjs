#!/usr/bin/env node
// Behaviour checks for 20261226024500_posting_route_base.sql: both posting
// routes are off and cannot be stored as anything else, only admins with a
// recent code read or set them, approvals need separate people, and who may
// post is exactly what the accepted ID review says.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks and the reviewed
// internal.current_verified_identity. The rules of a route approval are checked
// by opening a route inside subtransactions that are rolled back.
//
//   node --import tsx scripts/test-foundation-posting-route-base.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assertReadOnlyPreflight,
  executeGrants,
  sqlLiteral,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261226024500_posting_route_base.sql";
const LABEL = "posting route base";
const IDENTITY = "internal.current_verified_identity(uuid)";
const READERS = ["internal.posting_route_mode(text)", "internal.posting_permission_key(uuid,uuid)"];
const COMMANDS = [
  "internal.get_posting_route_settings()",
  "api.get_posting_route_settings()",
  "internal.set_posting_route_mode(text,text,text)",
  "api.set_posting_route_mode(text,text,text)",
];
const TABLES = [
  "posting_route_settings",
  "posting_route_mode_events",
  "posting_route_permissions",
  "posting_route_permission_events",
];
const ROUTES = ["shop_visit", "company"];
const REASON = "Synthetic setting reason";
const KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const NOT_APPLIED = /^posting route base: update not applied$/;
const APPLIED =
  /^posting route base: already applied; settings: 0; setting changes: 0; approvals: 0; approval events: 0$/;

const SETUP = { update: UPDATE, label: "routes", title: "Posting route base" };
await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin, admin2 }) => {
  const { q, json, fails, member, staff } = kit;
  // The world replaces the ID check with a stand-in; these checks need the real one.
  q(
    readFileSync(
      "database/foundation/current/functions/internal/current_verified_identity.sql",
      "utf8"
    )
  );
  const governor = world.staffUser("routes-governor", "governor");
  const moderator = world.staffUser("routes-moderator", "moderator");
  const reviewed = world.reviewedId("routes-reviewed", admin);
  /** A member with a confirmed phone and area but no ID review. */
  const withoutId = (label, phone) => {
    const person = { ...world.user(label), phone };
    q(`set session_replication_role=replica;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values('${person.id}',gen_random_uuid(),'${phone}');
      insert into private.verification_localities(owner_id,province_id,city_id)
        values('${person.id}','gp','gp_johannesburg');`);
    return person;
  };
  const shop = withoutId("routes-shop", "+27830000001");
  const company = withoutId("routes-company", "+27830000002");
  const plain = withoutId("routes-plain", "+27830000003");
  const shopPost = world.post(shop, "business", "business");
  const shopListing = world.post(shop, "listing", "market");
  const companyPost = world.post(company, "business", "business");
  const reviewedPost = world.post(reviewed, "business", "business");
  const identityOf = (person) =>
    q(`select coalesce(internal.current_verified_identity('${person.id}'),'none');`);
  /** Every existing function: its body, definition details and grants. */
  const functions = () =>
    json(`select jsonb_object_agg(p.oid::regprocedure::text,md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')))
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in('api','internal') and p.prokind='f';`);
  const functionsBefore = functions();

  await check("preflight: one read-only summary row; early rollback and drift refused", () => {
    assert.deepEqual(
      kit.preflight().map((row) => row[0]),
      ["summary"]
    );
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
    assertReadOnlyPreflight(database, kit.preflightSql);
    assert.match(fails(kit.rollbackSql, "55000"), /rollback precondition/);
    // The preflight names a drifted body; the update itself refuses a drifted guard.
    for (const [signature, refused] of [
      [IDENTITY, false],
      ["internal.staff_actor(text)", true],
      ["internal.append_only_guard()", true],
    ]) {
      const live = q(`select pg_get_functiondef('${signature}'::regprocedure);`);
      q(
        `do $$begin execute replace(pg_get_functiondef('${signature}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
      );
      assert.match(kit.preflight()[0][1], /unexpected state/);
      assert.ok(kit.preflight()[1][1].startsWith(`${signature} is not the reviewed body`));
      if (refused) assert.match(fails(kit.step.sql, "55000"), /posting route base precondition/);
      q(`${live};`);
    }
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
  });

  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  await check(
    "existing behaviour: no existing function changed, and none calls the new readers",
    () => {
      const after = functions();
      const added = Object.keys(after).filter((name) => !(name in functionsBefore));
      assert.deepEqual(added.sort(), [...READERS, ...COMMANDS].sort());
      for (const [name, value] of Object.entries(functionsBefore))
        assert.equal(after[name], value, name);
      assert.equal(
        q(`select string_agg(p.oid::regprocedure::text,' ' order by p.oid::regprocedure::text) from pg_proc p
        join pg_namespace n on n.oid=p.pronamespace where n.nspname in('api','internal','private','public')
        and p.prosrc ~ 'posting_route|posting_permission_key' and p.proname not in('posting_route_mode',
          'posting_permission_key','get_posting_route_settings','set_posting_route_mode');`),
        ""
      );
    }
  );

  await check("access: commands for signed-in callers only, readers and tables for nobody", () => {
    const grants = executeGrants(json, [...READERS, ...COMMANDS]);
    for (const name of READERS)
      assert.deepEqual(
        grants[name],
        { anon: false, authenticated: false, service_role: false },
        name
      );
    for (const name of COMMANDS)
      assert.deepEqual(
        grants[name],
        { anon: false, authenticated: true, service_role: false },
        name
      );
    for (const table of TABLES) {
      assert.equal(
        q(`select relrowsecurity from pg_class where oid='private.${table}'::regclass;`),
        "t"
      );
      for (const role of ["anon", "authenticated", "service_role"]) {
        assert.equal(
          q(
            `select has_table_privilege('${role}','private.${table}','select,insert,update,delete,truncate,references,trigger');`
          ),
          "f",
          `${role} ${table}`
        );
        fails(kit.asRole(role, `select * from private.${table};`), "42501");
        fails(kit.asRole(role, `insert into private.${table} default values;`), "42501");
        fails(kit.asRole(role, `delete from private.${table};`), "42501");
      }
    }
    assert.deepEqual(
      json(`select jsonb_object_agg(role||' '||capability,requires_recent_mfa) from private.staff_capabilities
        where capability like 'posting_route:%';`),
      {
        "admin posting_route:configure": true,
        "admin posting_route:review": false,
        "governor posting_route:review": false,
        "moderator posting_route:review": false,
        "admin posting_route:decide": true,
        "governor posting_route:decide": true,
      }
    );
  });

  const GET = "select api.get_posting_route_settings();";
  const setSql = (route, mode, reason = REASON) =>
    `select api.set_posting_route_mode(${[route, mode, reason].map((v) => (v === null ? "null" : sqlLiteral(v))).join(",")});`;
  const history = () => kit.count("private.posting_route_mode_events");

  await check("admin reads both routes as off while nothing is stored", () => {
    assert.deepEqual(json(staff(admin, GET)), {
      account_id: admin.id,
      routes: ROUTES.map((route) => ({ route, mode: "off", changed_at: null })),
      recent_changes: [],
    });
    for (const route of [...ROUTES.map(sqlLiteral), "'unknown'", "null"])
      assert.equal(q(`select internal.posting_route_mode(${route});`), "off");
  });

  await check("no other caller reads or sets a route, nor an admin with an old code", () => {
    const old = Math.floor(Date.now() / 1000) - 16 * 60;
    for (const sql of [GET, setSql("shop_visit", "off"), setSql("shop_visit", "on")]) {
      fails(kit.asRole("anon", sql), "42501");
      fails(kit.service(sql), "42501");
      fails(member(plain, sql), "42501", /second factor required/);
      fails(member(admin, sql), "42501", /second factor required/);
      fails(staff(moderator, sql), "42501", /capability not granted/);
      fails(staff(governor, sql), "42501", /capability not granted/);
      fails(staff(admin, sql, old), "42501", /recent second-factor verification required/);
    }
    assert.equal(history(), 0);
    assert.equal(kit.count("private.posting_route_settings"), 0);
  });

  await check("on and existing_only are refused by the command and by the tables", () => {
    for (const route of ROUTES)
      for (const mode of ["on", "existing_only"]) {
        fails(staff(admin, setSql(route, mode)), "PT409", /posting_route_not_ready/);
        fails(
          `insert into private.posting_route_settings(route,mode) values('${route}','${mode}');`,
          "23514"
        );
        fails(
          `insert into private.posting_route_mode_events(route,to_mode,changed_by,reason)
            values('${route}','${mode}','${admin.id}','${REASON}');`,
          "23514"
        );
        fails(
          `insert into private.posting_route_settings(route) values('${route}');
            update private.posting_route_settings set mode='${mode}' where route='${route}';`,
          "23514"
        );
        q(`delete from private.posting_route_settings;`);
      }
    assert.equal(history(), 0);
  });

  await check("setting off is logged once; wrong input is refused", () => {
    for (const [route, mode, reason] of [
      [null, "off", REASON],
      ["other", "off", REASON],
      ["company", null, REASON],
      ["company", "automatic", REASON],
      ["company", "off", null],
      ["company", "off", "four"],
      ["company", "off", "a line\nbreak"],
    ])
      fails(staff(admin, setSql(route, mode, reason)), "22023");
    assert.deepEqual(json(staff(admin, setSql("company", "off", `  ${REASON} `))), {
      route: "company",
      mode: "off",
      changed: true,
    });
    assert.equal(json(staff(admin2, setSql("company", "off"))).changed, false);
    const answer = json(staff(admin, GET));
    assert.deepEqual(
      answer.routes.map((r) => [r.route, r.mode, r.changed_at !== null]),
      [
        ["shop_visit", "off", false],
        ["company", "off", true],
      ]
    );
    assert.equal(answer.recent_changes.length, 1);
    const [{ changed_at: at, ...change }] = answer.recent_changes;
    assert.ok(at);
    assert.deepEqual(change, {
      route: "company",
      from_mode: null,
      to_mode: "off",
      changed_by: admin.id,
      reason: REASON,
    });
  });

  // ------------------------------------------------------------ approvals
  const approvalSql = (person, input = {}) => {
    const row = {
      owner_id: person.id,
      route: "shop_visit",
      approved_name: "Synthetic Corner Store",
      phone: person.phone ?? "+27830000009",
      city_id: "gp_johannesburg",
      address_text: "12 Example Street, Unit 4",
      gathered_by: moderator.id,
      approved_by: governor.id,
      ...input,
    };
    const names = Object.keys(row).filter((name) => row[name] !== null);
    return `insert into private.posting_route_permissions(${names.join(",")},expires_at)
      values(${names.map((name) => sqlLiteral(row[name])).join(",")},now()+interval '12 months')`;
  };
  const approve = (person, input) => q(`${approvalSql(person, input)} returning id;`);
  const COMPANY = {
    route: "company",
    address_text: null,
    registration_number: "2020/000001/07",
    sign_in_email: company.email,
  };

  await check("an approval needs three different people and the details of its route", () => {
    fails(`${approvalSql(shop, { approved_by: moderator.id })};`, "23514", /people_check/);
    fails(`${approvalSql(shop, { gathered_by: shop.id })};`, "23514", /people_check/);
    fails(`${approvalSql(shop, { approved_by: shop.id })};`, "23514", /people_check/);
    fails(`${approvalSql(shop, { gathered_by: null })};`, "23502");
    fails(`${approvalSql(shop, { approved_by: null })};`, "23502");
    for (const input of [
      { route: "other" },
      { address_text: null },
      { address_text: "-- ,, --" },
      { registration_number: "2020/000001/07" },
      { approved_name: " Padded" },
      { phone: "0830000001" },
      { route_key: "short" },
      { ...COMPANY, registration_number: "2020 000001 07" },
      { ...COMPANY, sign_in_email: "Mixed@Example.invalid" },
      { ...COMPANY, sign_in_email: null },
      { ...COMPANY, address_text: "12 Example Street" },
      { paused_at: "2026-12-26" },
      { stop_reason: "Reason without a time" },
      { ended_at: "2026-12-26" },
    ])
      fails(`${approvalSql(shop, input)};`, "23514");
    assert.equal(kit.count("private.posting_route_permissions"), 0);
  });

  await check("one open approval per account, tidied address and company; keys are random", () => {
    const id = approve(shop);
    const companyId = approve(company, COMPANY);
    fails(`${approvalSql(shop, { address_text: "99 Other Road" })};`, "23505", /owner_open_idx/);
    fails(
      `${approvalSql(plain, { address_text: "12  EXAMPLE street unit-4" })};`,
      "23505",
      /address_open_idx/
    );
    fails(
      `${approvalSql(plain, { ...COMPANY, sign_in_email: plain.email })};`,
      "23505",
      /company_open_idx/
    );
    const keyOf = (row) =>
      q(`select route_key from private.posting_route_permissions where id='${row}';`);
    const first = keyOf(id);
    assert.match(first, KEY);
    assert.match(keyOf(companyId), KEY);
    // The same details give another key each time.
    q(`delete from private.posting_route_permissions where id='${id}';`);
    const again = approve(shop);
    assert.notEqual(keyOf(again), first);
    fails(
      `${approvalSql(plain, { address_text: "1 Third Avenue", route_key: keyOf(again) })};`,
      "23505"
    );
    // A normal end and an end after a stop can be told apart; both free the address.
    q(
      `update private.posting_route_permissions set ended_at=now(),end_reason='Ended normally' where id='${again}';`
    );
    const second = approve(shop);
    q(
      `update private.posting_route_permissions set stopped_at=now(),stop_reason='Stopped by staff' where id='${second}';`
    );
    fails(`${approvalSql(shop)};`, "23505");
    q(
      `update private.posting_route_permissions set ended_at=now(),end_reason='Ended by staff' where id='${second}';`
    );
    assert.equal(
      q(
        `select string_agg((stopped_at is not null)::text,',' order by granted_at) from private.posting_route_permissions where owner_id='${shop.id}';`
      ),
      "false,true"
    );
    approve(shop);
  });

  await check("both histories are append-only and name who acted", () => {
    const open = q(
      `select id from private.posting_route_permissions where owner_id='${shop.id}' and ended_at is null;`
    );
    const event = (name, actor, reason) =>
      `insert into private.posting_route_permission_events(permission_id,event,actor_id,reason)
        values('${open}','${name}',${actor ? `'${actor.id}'` : "null"},${reason ? sqlLiteral(reason) : "null"});`;
    q(event("granted", governor, null));
    q(event("ended", null, "Ended by the system"));
    fails(event("granted", null, null), "23514");
    fails(event("stopped", governor, null), "23514");
    fails(event("deleted", governor, REASON), "23514");
    for (const table of ["posting_route_mode_events", "posting_route_permission_events"]) {
      fails(`update private.${table} set reason='Another reason';`, "23514", /append-only/);
      fails(`delete from private.${table};`, "23514", /append-only/);
      fails(`truncate private.${table};`, "23514", /append-only/);
    }
    // Its history keeps an approval (Postgres 17 answers 23503, later ones 23001).
    const kept = kit.run(`delete from private.posting_route_permissions where id='${open}';`);
    assert.match(kept.stderr, /ERROR:\s+(23503|23001):/);
  });

  const keySql = (person, post) =>
    `select coalesce(internal.posting_permission_key('${person.id}',${post ? `'${post}'` : "null"}),'none');`;

  await check(
    "while off, the posting key is exactly the accepted ID review, whatever is approved",
    () => {
      approve(reviewed, { address_text: "7 Reviewed Lane", phone: "+27830000007" });
      assert.equal(identityOf(reviewed), reviewed.fingerprint);
      for (const post of [null, reviewedPost, shopPost])
        assert.equal(q(keySql(reviewed, post)), reviewed.fingerprint);
      for (const [person, post] of [
        [shop, shopPost],
        [company, companyPost],
        [plain, null],
        [admin, null],
      ]) {
        assert.equal(identityOf(person), "none");
        assert.equal(q(keySql(person, null)), "none");
        if (post) assert.equal(q(keySql(person, post)), "none");
      }
      assert.equal(q("select internal.posting_permission_key(null,null) is null;"), "t");
      // Every account in the database, not only the ones above.
      assert.equal(
        q(`select count(*) from auth.users u where internal.posting_permission_key(u.id,null)
        is distinct from internal.current_verified_identity(u.id);`),
        "0"
      );
    }
  );

  await check("an opened route: only a running approval whose details still match", () => {
    q(`create function vmtest.key_after(p_change text,p_owner uuid,p_post uuid) returns text language plpgsql as $$
      declare answer text; begin
        execute p_change;
        answer:=coalesce(internal.posting_permission_key(p_owner,p_post),'none');
        raise exception using errcode='VMRB0';
      exception when sqlstate 'VMRB0' then return answer; end$$;`);
    /** The key once both routes are in `mode` and `change` was made; all rolled back. */
    const keyAfter = (person, post, change = "", mode = "on") =>
      q(
        `select vmtest.key_after(${sqlLiteral(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
        insert into private.posting_route_settings(route,mode) values('shop_visit','${mode}'),('company','${mode}')
          on conflict(route) do update set mode=excluded.mode;
        set local session_replication_role=replica; ${change}`)},'${person.id}',${post ? `'${post}'` : "null"});`
      );
    const openKey = (person) =>
      q(
        `select route_key from private.posting_route_permissions where owner_id='${person.id}' and ended_at is null;`
      );
    const [shopKey, companyKey] = [openKey(shop), openKey(company)];
    for (const mode of ["on", "existing_only"]) {
      assert.equal(keyAfter(shop, null, "", mode), shopKey);
      assert.equal(keyAfter(shop, shopPost, "", mode), shopKey);
      assert.equal(keyAfter(company, null, "", mode), companyKey);
      assert.equal(
        keyAfter(reviewed, reviewedPost, "", mode),
        reviewed.fingerprint,
        "the ID review first"
      );
      assert.equal(keyAfter(plain, null, "", mode), "none");
    }
    assert.equal(keyAfter(shop, null, "", "off"), "none");
    const approval = (person, change) =>
      `update private.posting_route_permissions set ${change} where owner_id='${person.id}' and ended_at is null;`;
    for (const change of [
      "paused_at=now(),pause_reason='Paused by staff'",
      "stopped_at=now(),stop_reason='Stopped by staff'",
      "ended_at=now(),end_reason='Ended normally'",
      "granted_at=now()-interval '2 days',expires_at=now()-interval '1 day'",
      "phone='+27830000099'",
    ])
      assert.equal(keyAfter(shop, null, approval(shop, change)), "none", change);
    for (const change of [
      `update private.verification_phone_proofs set revoked_at=now() where owner_id='${shop.id}';`,
      `delete from private.verification_localities where owner_id='${shop.id}';`,
      `update auth.users set banned_until=now()+interval '1 day',deleted_at=now() where id='${shop.id}';`,
      "update private.posting_route_settings set mode='off' where route='shop_visit';",
    ])
      assert.equal(keyAfter(shop, null, change), "none", change);
    // Posts: the owner's own business post in the approved city only.
    assert.equal(keyAfter(shop, shopListing), "none");
    assert.equal(keyAfter(shop, reviewedPost), "none");
    const otherCity = q(
      "select id from private.cities where id<>'gp_johannesburg' and province_id='gp' order by id limit 1;"
    );
    for (const city of [`'${otherCity}'`, "null"])
      assert.equal(
        keyAfter(
          shop,
          shopPost,
          `update private.posts set city_id=${city} where id='${shopPost}';`
        ),
        "none"
      );
    // An edit is checked with the post it edits.
    const second = world.post(shop, "business", "business");
    const link = `update private.posts set edit_of='${shopPost}' where id='${second}';`;
    assert.equal(keyAfter(shop, second, link), shopKey);
    assert.equal(
      keyAfter(
        shop,
        second,
        `${link} update private.posts set city_id='${otherCity}' where id='${shopPost}';`
      ),
      "none"
    );
    // A company: the confirmed sign-in email must still be the one checked,
    // and posts wait for approved branches.
    assert.equal(keyAfter(company, companyPost), "none");
    for (const change of ["email='other@example.invalid'", "email_confirmed_at=null"])
      assert.equal(
        keyAfter(company, null, `update auth.users set ${change} where id='${company.id}';`),
        "none"
      );
    // Nothing of this stays.
    assert.equal(q("select internal.posting_route_mode('shop_visit');"), "off");
    assert.equal(q(keySql(shop, null)), "none");
    fails("update private.posting_route_settings set mode='on';", "23514");
  });

  await check("the rollback refuses while records exist and works without them", () => {
    const refuse = () => assert.match(fails(kit.rollbackSql, "55000"), /records exist/);
    const clear = (table) => q(`set vm.retention='on'; delete from private.${table};`);
    refuse();
    clear("posting_route_mode_events");
    refuse(); // approvals and their history
    clear("posting_route_permission_events");
    refuse(); // approvals only
    clear("posting_route_permissions");
    q(`insert into private.posting_route_mode_events(route,to_mode,changed_by,reason)
      values('company','off','${admin.id}','${REASON}');`);
    refuse(); // a setting change only
    clear("posting_route_mode_events");
    // A stored setting other than off, as a later update could allow.
    q(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      update private.posting_route_settings set mode='on';`);
    refuse();
    q("update private.posting_route_settings set mode='off';");
    applySteps(database, [{ label: "rollback", sql: kit.rollbackSql }]);
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
    assert.deepEqual(functions(), functionsBefore);
    assert.equal(
      q("select count(*) from private.staff_capabilities where capability like 'posting_route:%';"),
      "0"
    );
    assert.equal(identityOf(reviewed), reviewed.fingerprint);
  });
});
