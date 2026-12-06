#!/usr/bin/env node
// Behaviour checks for 20261205214500_post_social_share_choice.sql (social
// media plan, WP5): a poster's answer to "Share this post on our social
// media?" for each of their original posts. An answer is stored with the
// wording and posting terms versions; no answer reads as no; yes needs posting
// terms that offer sharing (posting-v8, 20261205214600_posting_terms_v8.sql),
// their acceptance and an active account, while no never does; at most 200
// dashboard yeses a day; a copy's first answer is recorded as copy_form; a new
// post from a create form records its answer as create_form, and an edit or a
// malformed answer is refused; staff with social:share list the posts they may
// share and the recent withdrawals; the privacy export holds the answers (and
// the intro trial requests); erasure and retention delete them; the preflight
// is read only; drift is refused; apply -> rollback -> apply is clean.
//
// Replays database/foundation (prelude, candidate.sql, every update before
// this one) into the throwaway, network-less Postgres 17 container of the SQL
// lint gate. Members act as `authenticated` with synthetic claims and a live
// session row; staff with an AAL2 session; the website's server as
// `service_role`, staging the restored form's command exactly as the website
// does (src/lib/foundation/restored-post-route.ts). Posts, photos, slots,
// reports and closures are written as the database owner.
//
//   node --import tsx scripts/test-foundation-social-share.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  assertDriftRefused,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { buildRestoredPostInput } from "../src/lib/foundation/restored-post-input.ts";
import { SOCIAL_SHARE_WORDING_VERSION } from "../src/lib/social-share.ts";

const UPDATE = "20261205214500_post_social_share_choice.sql";
const TERMS_UPDATE = "20261205214600_posting_terms_v8.sql";
const CATALOGUE = JSON.parse(readFileSync("src/lib/legal/terms-documents/catalogue.json", "utf8"));
const V7 = { version: "posting-v7", document_hash: CATALOGUE.versions["posting-v7"] };
const V8 = { version: "posting-v8", document_hash: CATALOGUE.versions["posting-v8"] };
const WORDING = SOCIAL_SHARE_WORDING_VERSION;
const LIST = "api.list_my_post_social_share_choices()";
const SET = "api.set_my_post_social_share_choice(uuid,boolean,text)";
const STAFF_LIST = "api.list_shareable_posts(integer)";
const HELPERS = [
  "internal.social_share_terms_versions()",
  "internal.retention_social_share(integer)",
];
const NOT_APPLIED =
  /^social share: update not applied; current posting terms: posting-v[78]; choices: 0 \(table absent\)$/;
const APPLIED = /^social share: already applied; current posting terms: posting-v7; choices: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "socialshare", title: "Social share" },
  async ({ database, check, kit, world, admin }) => {
    const { q, json, fails, member, staff, service, preflight, steps, index } = kit;
    const termsStep = steps[index + 1];
    assert.equal(termsStep.label, TERMS_UPDATE);

    // ------------------------------------------------------ synthetic world
    q(`create function vmtest.photo(p_owner uuid) returns uuid language plpgsql as $$
      declare oid uuid:=gen_random_uuid(); begin
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(oid,p_owner,'image','media/'||oid,1000,1000,md5(oid::text)||md5(oid::text||'x'),'image/jpeg',1080,1920,'ready');
        return oid;
      end$$;
      -- A live public listing, funded by a staff-granted slot.
      create function vmtest.live(p_owner uuid) returns uuid language plpgsql as $$
      declare pid uuid:=vmtest.post(p_owner,'listing','market'); slot uuid; begin
        insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
          values(p_owner,'staff_grant',p_owner,10,10,1,now()-interval '1 day',now()+interval '60 days') returning id into slot;
        insert into private.post_activations(post_id,entitlement_id,owner_id) values(pid,slot,p_owner);
        update private.posts set status='live',published_at=now()-interval '1 day',visible_until=now()+interval '29 days'
          where id=pid;
        return pid;
      end$$;`);
    const verified = (label) => world.verified(label, admin);
    const draft = (owner) => world.post(owner, "listing", "market");
    const choicesSql = (owner) => member(owner, `select ${LIST.replace("()", "();")}`);
    const choices = (owner) => json(choicesSql(owner));
    const setSql = (owner, post, granted, wording = WORDING) =>
      member(
        owner,
        `select api.set_my_post_social_share_choice('${post}',${granted},${wording === null ? "null" : `'${wording}'`});`
      );
    const set = (owner, post, granted) => json(setSql(owner, post, granted));
    const events = (post) =>
      json(`select coalesce(jsonb_agg(jsonb_build_object('granted',granted,'source',source,
          'terms_version',terms_version,'wording_version',wording_version) order by recorded_at,id),'[]')
        from private.post_social_share_events where post_id='${post}';`);
    const accept = (owner, terms) =>
      json(
        member(
          owner,
          `select api.accept_posting_terms('${terms.version}','${terms.document_hash}');`
        )
      );
    const count = (where) =>
      Number(q(`select count(*) from private.post_social_share_events where ${where};`));
    // The restored listing form's command, staged by the server and consumed
    // by the member, as the website does.
    const stage = (owner, { terms, socialShare, extra = {}, target } = {}) => {
      const photo = q(`select vmtest.photo('${owner.id}');`);
      const request = randomUUID();
      const input = buildRestoredPostInput(
        "listings",
        {
          postRequestId: request,
          postingTerms: terms,
          title: "Social share fixture listing",
          description: "A synthetic description long enough for every rule of the form.",
          price_zar: 150,
          category: "other_items",
          attributes: {},
          condition: "good",
          contactMethods: ["form"],
          province: "Gauteng",
          city: "Johannesburg",
          images: [`https://media.verifymzansi.com/media/${photo}`],
          termsAccepted: true,
          ...(socialShare ? { socialShare } : {}),
        },
        undefined,
        false
      );
      const bound = {
        ...input,
        ...extra,
        ...(target ? { target_id: target } : {}),
        media: input.media.map(({ object_key, ...item }) => {
          assert.equal(object_key, `media/${photo}`);
          return { ...item, object_id: photo };
        }),
      };
      const digest = createHash("sha256").update(JSON.stringify(bound)).digest("hex");
      q(
        service(
          `select api.stage_frontend_post_command('${owner.id}','${request}','${digest}',$payload$${JSON.stringify(bound)}$payload$::jsonb);`
        )
      );
      return request;
    };
    const consumeSql = (owner, request) =>
      member(owner, `select api.consume_frontend_post_command('${request}');`);
    const posts = (owner) =>
      Number(q(`select count(*) from private.posts where owner_id='${owner.id}';`));

    // ------------------------------------------------------------ before
    await check("before the update: no table, no commands; the preflight is read only", () => {
      assert.equal(q("select to_regclass('private.post_social_share_events') is null;"), "t");
      assert.equal(q(`select to_regprocedure('${SET}') is null;`), "t");
      const rows = preflight();
      assert.deepEqual(
        rows.map((r) => r[0]),
        ["summary"],
        JSON.stringify(rows)
      );
      assert.match(rows[0][1], NOT_APPLIED);
      const write = database.psql(
        `${kit.preflightSql}\ninsert into vmtest.marker values(gen_random_uuid());`,
        ["-A", "-t", "-1", "-v", "VERBOSITY=verbose"]
      );
      assert.notEqual(write.status, 0);
    });
    await check("drift and a premature rollback are refused", () => {
      assertDriftRefused(kit, {
        label: "social share",
        signatures: [
          "internal.consume_frontend_post_command(uuid)",
          "internal.erase_closed_account(uuid,text)",
          "internal.frontend_privacy_export_data(uuid)",
          "internal.run_retention(integer)",
        ],
        rows: 2,
      });
    });

    // ------------------------------------------------------------- apply
    await applyAndProveRollback(kit, database, check, {
      label: "social share",
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("grants: three member and staff commands; helpers for nobody", () => {
      const grants = executeGrants(json, [LIST, SET, STAFF_LIST, ...HELPERS]);
      for (const fn of [LIST, SET, STAFF_LIST]) {
        assert.deepEqual(grants[fn], { anon: false, authenticated: true, service_role: false }, fn);
        assert.equal(
          q(`select prosecdef from pg_proc where oid='${fn}'::regprocedure;`),
          "f",
          `${fn} is security invoker`
        );
      }
      for (const fn of HELPERS)
        assert.deepEqual(
          grants[fn],
          { anon: false, authenticated: false, service_role: false },
          fn
        );
      assert.equal(
        q(
          "select relrowsecurity from pg_class where oid='private.post_social_share_events'::regclass;"
        ),
        "t"
      );
      fails(
        member(world.user("share-nobody"), "select * from private.post_social_share_events;"),
        "42501"
      );
      assert.equal(
        q(
          "select count(*) from private.staff_capabilities where capability='social:share' and role='admin' and not requires_recent_mfa;"
        ),
        "1"
      );
    });

    // ------------------------------------------- posting-v7: no is allowed
    const ana = verified("share-ana");
    const anaDraft = draft(ana);
    await check("with posting-v7 current, no answer reads as no and yes is refused", () => {
      assert.deepEqual(choices(ana), { available: false, terms_accepted: false, items: [] });
      fails(setSql(ana, anaDraft, true), "PT409", /not offered with the current posting terms/);
      const saved = set(ana, anaDraft, false);
      assert.equal(saved.granted, false);
      assert.deepEqual(events(anaDraft), [
        {
          granted: false,
          source: "dashboard",
          terms_version: "posting-v7",
          wording_version: WORDING,
        },
      ]);
      // The same answer again changes nothing.
      assert.deepEqual(set(ana, anaDraft, false), saved);
      assert.equal(count(`post_id='${anaDraft}'`), 1);
      assert.deepEqual(choices(ana).items, [
        { post_id: anaDraft, granted: false, recorded_at: saved.recorded_at },
      ]);
    });

    await check("answers only for the caller's own original posts, with a valid wording", () => {
      const other = verified("share-other");
      fails(setSql(other, anaDraft, false), "42501", /own original post required/);
      fails(setSql(ana, randomUUID(), false), "42501");
      const edit = q(`set session_replication_role=replica;
        insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id,edit_of)
          select gen_random_uuid(),owner_id,kind,area,category_key,title,description,province_id,city_id,id
          from private.posts where id='${anaDraft}' returning id;`)
        .split("\n")
        .find((line) => /^[0-9a-f-]{36}$/.test(line));
      fails(setSql(ana, edit, false), "42501");
      q(`set session_replication_role=replica; delete from private.posts where id='${edit}';`);
      for (const wording of [null, "Bad Wording", "-x", "a".repeat(41)])
        fails(
          setSql(ana, anaDraft, false, wording),
          "22023",
          /invalid social media sharing answer/
        );
      fails(
        member(ana, `select api.set_my_post_social_share_choice('${anaDraft}',null,'${WORDING}');`),
        "22023"
      );
      // Signed out: no member.
      fails(
        `set role anon; select ${SET.replace("(uuid,boolean,text)", "")}('${anaDraft}',false,'${WORDING}');`,
        "42501"
      );
    });

    await check(
      "a create form's answer with posting terms that do not offer sharing is refused",
      () => {
        const before = posts(ana);
        accept(ana, V7);
        const request = stage(ana, {
          terms: V7,
          extra: { social_share: { granted: false, wording_version: WORDING } },
        });
        fails(consumeSql(ana, request), "22023", /not offered with these posting terms/);
        assert.equal(posts(ana), before, "nothing was created");
        // The website refuses it before staging.
        assert.throws(
          () =>
            stage(ana, { terms: V7, socialShare: { granted: false, wording_version: WORDING } }),
          /Reload the page/
        );
      }
    );

    // -------------------------------------------- posting-v8 offers sharing
    applySteps(database, [termsStep]);
    await check("once posting-v8 is current, the update cannot be rolled back", () => {
      assert.match(fails(kit.rollbackSql, "55000"), /rollback precondition/);
      assert.match(preflight()[0][1], /current posting terms: posting-v8; choices: \d+$/);
    });

    await check("yes needs posting-v8 accepted, then records it; no never does", () => {
      assert.deepEqual(choices(ana).available, true);
      assert.deepEqual(choices(ana).terms_accepted, false);
      fails(setSql(ana, anaDraft, true), "PT409", /accept the current posting terms first/);
      accept(ana, V8);
      assert.equal(choices(ana).terms_accepted, true);
      assert.equal(set(ana, anaDraft, true).granted, true);
      assert.equal(set(ana, anaDraft, false).granted, false);
      assert.deepEqual(
        events(anaDraft).map((e) => `${e.granted} ${e.source} ${e.terms_version}`),
        ["false dashboard posting-v7", "true dashboard posting-v8", "false dashboard posting-v8"]
      );
      assert.equal(choices(ana).items[0].granted, false);
      // No needs no acceptance of the current terms.
      const bheki = verified("share-bheki");
      const theirs = draft(bheki);
      assert.equal(set(bheki, theirs, false).granted, false);
    });

    await check("a restricted member cannot say yes but can say no", () => {
      const cebo = verified("share-cebo");
      const post = draft(cebo);
      accept(cebo, V8);
      q(`update auth.users set banned_until=now()+interval '1 day' where id='${cebo.id}';`);
      fails(setSql(cebo, post, true), "42501", /active authenticated member required/);
      assert.equal(set(cebo, post, false).granted, false);
      assert.equal(choices(cebo).items.length, 1);
    });

    await check(
      "at most 200 dashboard yeses a day; no, create form and copy answers are not counted (LIM-F-set_my_post_social_share_choice)",
      () => {
        const dudu = verified("share-dudu");
        accept(dudu, V8);
        const old = draft(dudu);
        // 199 yeses in the last day and one older than a day, written directly.
        q(`insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source,recorded_at)
          select gen_random_uuid(),'${dudu.id}'::uuid,true,'${WORDING}','posting-v8','dashboard',now()-interval '1 hour'
            from generate_series(1,199)
          union all select '${old}'::uuid,'${dudu.id}'::uuid,true,'${WORDING}','posting-v8','dashboard',now()-interval '25 hours'
          union all select gen_random_uuid(),'${dudu.id}'::uuid,true,'${WORDING}','posting-v8','create_form',now()
            from generate_series(1,5);`);
        const two = [draft(dudu), draft(dudu)];
        assert.equal(set(dudu, two[0], true).granted, true, "the 200th");
        fails(setSql(dudu, two[1], true), "PT429", /too many changes today/);
        assert.equal(set(dudu, two[1], false).granted, false, "no is never capped");
        // A copy's first answer is the copy form's, not the dashboard's.
        const copy = draft(dudu);
        q(`insert into private.post_copies(post_id,source_post_id,source_photo_sha256,request_id)
          values('${copy}','${old}','{}','${randomUUID()}');`);
        assert.equal(set(dudu, copy, true).granted, true);
        assert.deepEqual(events(copy)[0].source, "copy_form");
        // Its later answers are the dashboard's.
        set(dudu, copy, false);
        assert.deepEqual(
          events(copy).map((e) => e.source),
          ["copy_form", "dashboard"]
        );
        fails(setSql(dudu, copy, true), "PT429");
      }
    );

    await check("a new post from a create form records its answer as create_form", () => {
      const eli = verified("share-eli");
      // The website requires the answer once the terms offer sharing.
      assert.throws(() => stage(eli, { terms: V8 }), /Choose yes or no to continue/);
      const request = stage(eli, {
        terms: V8,
        socialShare: { granted: true, wording_version: WORDING },
      });
      const made = json(consumeSql(eli, request));
      assert.deepEqual(events(made.original_id), [
        {
          granted: true,
          source: "create_form",
          terms_version: "posting-v8",
          wording_version: WORDING,
        },
      ]);
      // A repeat returns the same result and records nothing more.
      assert.deepEqual(json(consumeSql(eli, request)), made);
      assert.equal(count(`post_id='${made.original_id}'`), 1);
      assert.deepEqual(
        choices(eli).items.map((i) => i.granted),
        [true]
      );
    });

    await check(
      "an edit's answer and a malformed answer are refused before anything changes",
      () => {
        const fezi = verified("share-fezi");
        const before = posts(fezi);
        const answer = { granted: false, wording_version: WORDING };
        const target = draft(fezi);
        const onEdit = stage(fezi, { terms: V8, socialShare: answer, target });
        fails(consumeSql(fezi, onEdit), "22023", /chosen in the dashboard for a saved post/);
        for (const social_share of [
          { granted: "yes", wording_version: WORDING },
          { granted: true },
          { granted: true, wording_version: WORDING, extra: 1 },
          { granted: true, wording_version: "Not valid" },
          true,
        ]) {
          const request = stage(fezi, { terms: V8, socialShare: answer, extra: { social_share } });
          fails(consumeSql(fezi, request), "22023", /invalid social media sharing answer/);
        }
        assert.equal(posts(fezi), before + 1, "only the fixture draft exists");
        assert.equal(count(`account_id='${fezi.id}'`), 0);
      }
    );

    // --------------------------------------------------- the staff list
    await check(
      "staff with social:share list live public posts with a yes and recent withdrawals (LIM-F-list_shareable_posts)",
      () => {
        const gogo = verified("share-gogo");
        accept(gogo, V8);
        const shared = q(`select vmtest.live('${gogo.id}');`);
        const reported = q(`select vmtest.live('${gogo.id}');`);
        const withdrawn = q(`select vmtest.live('${gogo.id}');`);
        const gone = q(`select vmtest.live('${gogo.id}');`);
        const notLive = draft(gogo);
        const never = q(`select vmtest.live('${gogo.id}');`);
        void never;
        for (const post of [shared, reported, withdrawn, gone, notLive]) set(gogo, post, true);
        set(gogo, withdrawn, false);
        set(gogo, gone, false);
        q(`set session_replication_role=replica;
          insert into private.reports(post_id,subject_account_id,category,description,reporter_ip_hmac)
            values('${reported}','${gogo.id}','scam','A synthetic open report','${"h".repeat(43)}');
          delete from private.posts where id='${gone}';`);
        const list = json(staff(admin, `select api.list_shareable_posts(500);`));
        const ids = list.shareable.map((r) => r.post_id);
        assert.ok(ids.includes(shared), JSON.stringify(list));
        for (const excluded of [reported, withdrawn, gone, notLive, never])
          assert.ok(!ids.includes(excluded), excluded);
        const row = list.shareable.find((r) => r.post_id === shared);
        assert.equal(row.kind, "listing");
        assert.equal(row.area, "market");
        assert.equal(row.public_path, `/listing/${shared}`);
        assert.ok(row.shared_since);
        const back = list.withdrawn_recently;
        const w = back.find((r) => r.post_id === withdrawn);
        assert.equal(w.public_path, `/listing/${withdrawn}`);
        assert.ok(w.shared_since < w.withdrawn_at);
        const g = back.find((r) => r.post_id === gone);
        assert.equal(g.kind, null);
        assert.equal(g.public_path, null);
        // Limits.
        for (const limit of [0, 501, "null"])
          fails(
            staff(admin, `select api.list_shareable_posts(${limit});`),
            "22023",
            /limit 1 to 500/
          );
        assert.equal(json(staff(admin, "select api.list_shareable_posts(1);")).shareable.length, 1);
        // Moderators and members have no social:share.
        const moderator = world.staffUser("share-moderator", "moderator");
        fails(
          staff(moderator, "select api.list_shareable_posts(10);"),
          "42501",
          /capability not granted/
        );
        fails(member(gogo, "select api.list_shareable_posts(10);"), "42501");
      }
    );

    await check("a restricted or banned owner's yes leaves the staff list", () => {
      const sipho = verified("share-sipho");
      const thandi = verified("share-thandi");
      accept(sipho, V8);
      accept(thandi, V8);
      const restricted = q(`select vmtest.live('${sipho.id}');`);
      const banned = q(`select vmtest.live('${thandi.id}');`);
      set(sipho, restricted, true);
      set(thandi, banned, true);
      const listed = () =>
        json(staff(admin, "select api.list_shareable_posts(500);")).shareable.map((r) => r.post_id);
      assert.ok(listed().includes(restricted) && listed().includes(banned));
      // An emergency suspension while a report is reviewed, and an Auth ban.
      q(`select set_config('session_replication_role','replica',false);
        insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at,ends_at)
          values(gen_random_uuid(),'${sipho.id}','suspension','Emergency suspension while a report is reviewed',true,now(),now()+interval '7 days');
        select set_config('session_replication_role','origin',false);
        update auth.users set banned_until=now()+interval '100 years' where id='${thandi.id}';`);
      const after = listed();
      assert.ok(!after.includes(restricted), "restricted owner");
      assert.ok(!after.includes(banned), "banned owner");
    });

    await check(
      "withdrawals older than 30 days drop off the staff list (LIM-F-list_shareable_posts-withdrawn)",
      () => {
        const hlengi = verified("share-hlengi");
        const post = q(`select vmtest.live('${hlengi.id}');`);
        q(`insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source,recorded_at)
        values('${post}','${hlengi.id}',true,'${WORDING}','posting-v8','dashboard',now()-interval '40 days'),
          ('${post}','${hlengi.id}',false,'${WORDING}','posting-v8','dashboard',now()-interval '31 days');`);
        const list = json(staff(admin, "select api.list_shareable_posts(500);"));
        assert.ok(!list.withdrawn_recently.some((r) => r.post_id === post));
        assert.ok(!list.shareable.some((r) => r.post_id === post));
        // A no that never followed a yes is no withdrawal.
        const onlyNo = q(`select vmtest.live('${hlengi.id}');`);
        set(hlengi, onlyNo, false);
        const again = json(staff(admin, "select api.list_shareable_posts(500);"));
        assert.ok(!again.withdrawn_recently.some((r) => r.post_id === onlyNo));
        assert.ok(again.withdrawn_recently.some((r) => r.post_id === anaDraft));
      }
    );

    // ---------------------------------------------- export and erasure
    await check("the privacy export holds 51 datasets, with the answers and trial requests", () => {
      q(`insert into private.intro_trial_requests(post_id,owner_id) values('${anaDraft}','${ana.id}')
        on conflict do nothing;`);
      const exported = json(`select internal.frontend_privacy_export_data('${ana.id}');`);
      assert.equal(Object.keys(exported).length, 51);
      // Each post's latest answer, then every answer, newest first.
      assert.deepEqual(
        exported.social_share_choices.map(
          (r) => `${r.post_id} ${r.granted} ${r.source} ${r.terms_version}`
        ),
        [`${anaDraft} false dashboard posting-v8`]
      );
      assert.deepEqual(
        exported.social_share_history.map(
          (r) => `${r.post_id} ${r.granted} ${r.source} ${r.terms_version}`
        ),
        [
          `${anaDraft} false dashboard posting-v8`,
          `${anaDraft} true dashboard posting-v8`,
          `${anaDraft} false dashboard posting-v7`,
        ]
      );
      assert.equal(Number(exported.social_share_history_summary[0].total), 3);
      assert.deepEqual(
        Object.keys(exported.social_share_history[0]).sort(),
        Object.keys(exported.social_share_choices[0]).sort()
      );
      assert.deepEqual(Object.keys(exported.social_share_choices[0]).sort(), [
        "granted",
        "post_id",
        "recorded_at",
        "source",
        "terms_version",
        "wording_version",
      ]);
      assert.deepEqual(
        exported.intro_trial_requests.map((r) => r.post_id),
        [anaDraft]
      );
    });

    await check(
      "many answers keep the privacy export within its 2,500-row limit (LIM-F-export_social_share, LIM-F-export_social_share-history)",
      () => {
        const nandi = verified("share-nandi");
        const post = draft(nandi);
        q(`insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source,recorded_at)
          select '${post}','${nandi.id}',g % 2 = 0,'${WORDING}','posting-v8','dashboard',now()-make_interval(secs => 3000-g)
            from generate_series(1,2600) g;`);
        const exported = json(`select internal.frontend_privacy_export_data('${nandi.id}');`);
        assert.equal(exported.social_share_choices.length, 1);
        assert.equal(exported.social_share_choices[0].granted, true);
        assert.equal(exported.social_share_history.length, 2000);
        assert.equal(exported.social_share_history[0].granted, true);
        assert.equal(Number(exported.social_share_history_summary[0].total), 2600);
      }
    );

    await check("answers cannot be changed or deleted outside retention and erasure", () => {
      fails(
        `update private.post_social_share_events set granted=true where account_id='${ana.id}';`,
        "23514"
      );
      fails(`delete from private.post_social_share_events where account_id='${ana.id}';`, "23514");
      fails("truncate private.post_social_share_events;", "23514", /append-only/);
    });

    // A closure (closed `days` ago) and its erasure record, as closing does.
    const closeAccount = (who, days) =>
      q(`insert into private.account_closures(user_id,closed_at,evidence_delete_after)
          values('${who.id}',now()-interval '${days} days',now()-interval '${days} days'+interval '90 days');
        insert into private.account_erasures(user_id,closed_at,erase_after,closed_by)
          values('${who.id}',now()-interval '${days} days',now()-interval '${days} days'+interval '30 days','member');`);

    await check("erasing a closed account deletes its answers", () => {
      const iris = verified("share-iris");
      set(iris, draft(iris), false);
      closeAccount(iris, 31);
      const erased = json(`select internal.erase_closed_account('${iris.id}','staff');`);
      assert.ok(erased, JSON.stringify(erased));
      assert.equal(count(`account_id='${iris.id}'`), 0, JSON.stringify(erased));
    });

    await check(
      "retention deletes answers 30 days after the account closes, unless on legal hold (LIM-F-retention_social_share, LIM-F-retention_social_share-closed)",
      () => {
        const closed = (label, days, hold) => {
          const who = verified(label);
          set(who, draft(who), false);
          closeAccount(who, days);
          if (hold)
            q(`insert into private.legal_holds(subject_id,reason,placed_by)
              values('${who.id}','Synthetic legal hold','${admin.id}');`);
          return who;
        };
        const old = closed("share-old", 31);
        const recent = closed("share-recent", 10);
        const held = closed("share-held", 45, true);
        // Erasure would remove the oldest first; retention is checked on its own.
        assert.equal(
          q(
            "select set_config('vm.retention','on',false); select internal.retention_social_share(100);"
          )
            .split("\n")
            .at(-1),
          "1"
        );
        assert.equal(count(`account_id='${old.id}'`), 0);
        assert.equal(count(`account_id='${recent.id}'`), 1);
        assert.equal(count(`account_id='${held.id}'`), 1);
        assert.equal(count(`account_id='${ana.id}'`), 3, "open accounts keep theirs");
        for (const limit of [0, 5001])
          fails(`select internal.retention_social_share(${limit});`, "22023", /limit 1 to 5000/);
        // The daily retention run includes it.
        assert.ok("social_share" in json("select internal.run_retention(100);"));
      }
    );

    const later = steps.slice(index + 2);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep the answers and the commands", () => {
        assert.equal(count(`account_id='${ana.id}'`), 3);
        assert.equal(choices(ana).items.length, 1);
      });
    }
  }
);
