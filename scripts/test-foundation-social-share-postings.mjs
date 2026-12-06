#!/usr/bin/env node
// Behaviour checks for 20261206092356_social_share_postings.sql (staff social
// sharing tool): staff with social:share mark a post as posted on one of our
// four social media accounts (Facebook, Instagram, TikTok, YouTube) and clear
// the mark when the share comes down. Only a post that may be shared now can be
// marked; a mark can always be cleared, also for a withdrawn or deleted post;
// repeats record nothing; the list shows every current mark with who made it
// and whether the post may still be shared; a deleted post keeps its marks;
// a staff member's account erasure is never blocked; retention deletes a
// share's record 12 months after it was removed, never a current mark; the
// marks are append-only; the preflight is read only; drift is refused; apply
// -> rollback -> apply is clean; the live website's commands are unchanged.
//
// Replays database/foundation (prelude, candidate.sql, every update before
// this one) into the throwaway, network-less Postgres 17 container of the SQL
// lint gate. Members act as `authenticated` with synthetic claims and a live
// session row; staff with an AAL2 session. Posts and reports are written as
// the database owner.
//
//   node --import tsx scripts/test-foundation-social-share-postings.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  assertDriftRefused,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { SOCIAL_SHARE_WORDING_VERSION } from "../src/lib/social-share.ts";

const UPDATE = "20261206092356_social_share_postings.sql";
const CATALOGUE = JSON.parse(readFileSync("src/lib/legal/terms-documents/catalogue.json", "utf8"));
const V8 = { version: "posting-v8", document_hash: CATALOGUE.versions["posting-v8"] };
const MARK = "api.mark_social_share_posting(uuid,text)";
const CLEAR = "api.clear_social_share_posting(uuid,text)";
const LIST = "api.list_social_share_postings(integer)";
const HELPERS = ["internal.post_social_shareable(uuid)"];
const NOT_APPLIED =
  /^social share postings: update not applied; shareable answers table: present; marks: 0 \(table absent\)$/;
const APPLIED =
  /^social share postings: already applied; shareable answers table: present; marks: \d+$/;
const PLATFORMS = ["facebook", "instagram", "tiktok", "youtube"];

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "sharepostings", title: "Social share postings" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, member, staff, preflight, steps, index } = kit;

    // ------------------------------------------------------ synthetic world
    q(`-- A live public listing, funded by a staff-granted slot.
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
    const accept = (owner) =>
      json(
        member(owner, `select api.accept_posting_terms('${V8.version}','${V8.document_hash}');`)
      );
    const share = (owner, post, granted) =>
      json(
        member(
          owner,
          `select api.set_my_post_social_share_choice('${post}',${granted},'${SOCIAL_SHARE_WORDING_VERSION}');`
        )
      );
    const markSql = (who, post, platform) =>
      staff(
        who,
        `select api.mark_social_share_posting('${post}',${platform === null ? "null" : `'${platform}'`});`
      );
    const clearSql = (who, post, platform) =>
      staff(
        who,
        `select api.clear_social_share_posting('${post}',${platform === null ? "null" : `'${platform}'`});`
      );
    const mark = (who, post, platform) => json(markSql(who, post, platform));
    const clear = (who, post, platform) => json(clearSql(who, post, platform));
    const list = (who = admin, limit = 2000) =>
      json(staff(who, `select api.list_social_share_postings(${limit});`)).items;
    const onAccounts = (post, who = admin) =>
      list(who)
        .filter((row) => row.post_id === post)
        .map((row) => row.platform)
        .sort();
    const count = (where) =>
      Number(q(`select count(*) from private.social_share_posting_events where ${where};`));
    const shortName = (who) =>
      q(
        `select coalesce(internal.profile_public_name((select display_name from private.profiles where account_id='${who.id}')),'');`
      ) || null;

    // ------------------------------------------------------------ before
    await check("before the update: no table, no commands; the preflight is read only", () => {
      assert.equal(q("select to_regclass('private.social_share_posting_events') is null;"), "t");
      assert.equal(q(`select to_regprocedure('${MARK}') is null;`), "t");
      const [summary, ...problems] = preflight();
      assert.equal(problems.length, 0, JSON.stringify(problems));
      assert.equal(summary[0], "summary");
      assert.match(summary[1], NOT_APPLIED);
      // The preflight's own read-only transaction refuses a write after it.
      const writeAfter = [kit.preflightSql, "insert into vmtest.marker values(gen_random_uuid());"];
      const refused = database.psql(writeAfter.join("\n"), ["-A", "-t", "-1"]);
      assert.notEqual(refused.status, 0);
    });
    await check("drift and a premature rollback are refused", () => {
      assertDriftRefused(kit, {
        label: "social share postings",
        signatures: ["internal.retention_social_share(integer)"],
        rows: 2,
      });
    });

    // The live website's commands, before the update.
    const liveCommands = [
      "api.list_shareable_posts(integer)",
      "api.set_my_post_social_share_choice(uuid,boolean,text)",
      "api.list_my_post_social_share_choices()",
    ];
    const signatures = () =>
      q(`select string_agg(pg_get_function_identity_arguments(p.oid)||' -> '||pg_get_function_result(p.oid)||' '||md5(p.prosrc),' | '
          order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='api' and p.proname in ('list_shareable_posts','set_my_post_social_share_choice',
          'list_my_post_social_share_choices','run_retention');`);
    const beforeSignatures = signatures();

    // ------------------------------------------------------------- apply
    await applyAndProveRollback(kit, database, check, {
      label: "social share postings",
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("the live website's commands are unchanged (apply-first is safe)", () => {
      assert.equal(signatures(), beforeSignatures);
      for (const fn of liveCommands) assert.notEqual(q(`select to_regprocedure('${fn}');`), "");
    });

    await check("grants: three staff commands; the helper for nobody; the table closed", () => {
      const grants = executeGrants(json, [MARK, CLEAR, LIST, ...HELPERS]);
      const members = new Set([MARK, CLEAR, LIST]);
      for (const [fn, granted] of Object.entries(grants))
        assert.deepEqual(
          granted,
          { anon: false, authenticated: members.has(fn), service_role: false },
          fn
        );
      // The commands run as the caller; only their internal functions are definers.
      assert.equal(
        q(
          `select count(*) from pg_proc where prosecdef and oid in ('${MARK}'::regprocedure,'${CLEAR}'::regprocedure,'${LIST}'::regprocedure);`
        ),
        "0"
      );
      assert.equal(
        q(
          "select relrowsecurity from pg_class where oid='private.social_share_posting_events'::regclass;"
        ),
        "t"
      );
      fails(
        member(world.user("postings-nobody"), "select * from private.social_share_posting_events;"),
        "42501"
      );
      // No foreign key: a mark outlives its post, and a staff member's
      // erasure never waits on it.
      assert.equal(
        q(
          "select count(*) from pg_constraint where conrelid='private.social_share_posting_events'::regclass and contype='f';"
        ),
        "0"
      );
    });

    // ------------------------------------------------------- the world
    const ana = verified("postings-ana");
    accept(ana);
    const shared = q(`select vmtest.live('${ana.id}');`);
    const withdrawn = q(`select vmtest.live('${ana.id}');`);
    const reported = q(`select vmtest.live('${ana.id}');`);
    const gone = q(`select vmtest.live('${ana.id}');`);
    const never = q(`select vmtest.live('${ana.id}');`);
    const draft = world.post(ana, "listing", "market");
    for (const post of [shared, withdrawn, reported, gone, draft]) share(ana, post, true);

    await check("staff mark a shareable post as posted on each account, once", () => {
      const first = mark(admin, shared, "facebook");
      assert.equal(first.post_id, shared);
      assert.equal(first.platform, "facebook");
      assert.equal(first.posted, true);
      assert.equal(first.repeated, false);
      assert.ok(first.recorded_at);
      // Marking again records nothing and answers the first mark.
      const again = mark(admin2, shared, "facebook");
      assert.deepEqual(again, { ...first, repeated: true });
      assert.equal(count(`post_id='${shared}'`), 1);
      for (const platform of ["instagram", "tiktok", "youtube"]) mark(admin, shared, platform);
      assert.deepEqual(onAccounts(shared), PLATFORMS);
      const row = list().find((r) => r.post_id === shared && r.platform === "facebook");
      assert.deepEqual(Object.keys(row).sort(), [
        "area",
        "kind",
        "platform",
        "post_id",
        "posted_at",
        "posted_by_me",
        "posted_by_name",
        "public_path",
        "shareable",
        "title",
      ]);
      assert.equal(row.posted_at, first.recorded_at);
      assert.equal(row.posted_by_me, true);
      assert.equal(row.posted_by_name, shortName(admin));
      assert.equal(row.kind, "listing");
      assert.equal(row.area, "market");
      assert.equal(row.public_path, `/listing/${shared}`);
      assert.equal(row.shareable, true);
      assert.ok(row.title.startsWith("Fixture listing"));
      // Another admin sees who marked it.
      const theirs = list(admin2).find((r) => r.post_id === shared && r.platform === "facebook");
      assert.equal(theirs.posted_by_me, false);
    });

    await check(
      "a post that may not be shared now cannot be marked (social_share_not_shareable)",
      () => {
        q(`set session_replication_role=replica;
        insert into private.reports(post_id,subject_account_id,category,description,reporter_ip_hmac)
          values('${reported}','${ana.id}','scam','A synthetic open report','${"h".repeat(43)}');`);
        for (const post of [never, draft, reported, randomUUID()])
          fails(markSql(admin, post, "facebook"), "PT409", /may not be shared now/);
        // A no after a yes.
        mark(admin, withdrawn, "instagram");
        share(ana, withdrawn, false);
        fails(markSql(admin, withdrawn, "facebook"), "PT409", /may not be shared now/);
        assert.equal(count(`post_id in ('${never}','${draft}','${reported}')`), 0);
      }
    );

    await check("a withdrawn post keeps its marks until staff clear them", () => {
      const row = list().find((r) => r.post_id === withdrawn);
      assert.equal(row.platform, "instagram");
      assert.equal(row.shareable, false);
      const cleared = clear(admin2, withdrawn, "instagram");
      assert.equal(cleared.posted, false);
      assert.equal(cleared.repeated, false);
      assert.deepEqual(onAccounts(withdrawn), []);
      // Clearing again, or an account it was never on, records nothing.
      assert.equal(clear(admin2, withdrawn, "instagram").repeated, true);
      const unmarked = clear(admin, withdrawn, "tiktok");
      assert.equal(unmarked.repeated, true);
      assert.equal(unmarked.recorded_at, null);
      assert.deepEqual(
        json(`select jsonb_agg(action order by recorded_at,id) from private.social_share_posting_events
          where post_id='${withdrawn}';`),
        ["posted", "removed"]
      );
      // Clearing then marking a shareable post again is a new mark.
      clear(admin, shared, "youtube");
      assert.deepEqual(onAccounts(shared), ["facebook", "instagram", "tiktok"]);
      assert.equal(mark(admin, shared, "youtube").repeated, false);
      assert.deepEqual(onAccounts(shared), PLATFORMS);
    });

    await check("a deleted post keeps its marks; they can be cleared, never added", () => {
      mark(admin, gone, "tiktok");
      q(`set session_replication_role=replica; delete from private.posts where id='${gone}';`);
      const row = list().find((r) => r.post_id === gone);
      assert.equal(row.platform, "tiktok");
      assert.equal(row.kind, null);
      assert.equal(row.area, null);
      assert.equal(row.title, null);
      assert.equal(row.public_path, null);
      assert.equal(row.shareable, false);
      fails(markSql(admin, gone, "facebook"), "PT409", /may not be shared now/);
      assert.equal(clear(admin, gone, "tiktok").repeated, false);
      assert.deepEqual(onAccounts(gone), []);
    });

    await check("a post no longer shown publicly keeps its mark, without a link", () => {
      const paused = q(`select vmtest.live('${ana.id}');`);
      share(ana, paused, true);
      mark(admin, paused, "facebook");
      assert.equal(list().find((r) => r.post_id === paused).public_path, `/listing/${paused}`);
      q(
        `set session_replication_role=replica; update private.posts set status='paused' where id='${paused}';`
      );
      const row = list().find((r) => r.post_id === paused);
      assert.equal(row.public_path, null);
      assert.equal(row.shareable, false);
      assert.ok(row.title);
      assert.equal(clear(admin, paused, "facebook").repeated, false);
    });

    await check("bad input, moderators, members and signed-out callers are refused", () => {
      for (const platform of [null, "twitter", "Facebook", ""])
        fails(markSql(admin, shared, platform), "22023", /post and social media account required/);
      fails(clearSql(admin, shared, "x"), "22023", /post and social media account required/);
      fails(
        staff(admin, "select api.mark_social_share_posting(null,'facebook');"),
        "22023",
        /post and social media account required/
      );
      const moderator = world.staffUser("postings-moderator", "moderator");
      for (const sql of [
        markSql(moderator, shared, "facebook"),
        clearSql(moderator, shared, "facebook"),
        staff(moderator, "select api.list_social_share_postings(10);"),
      ])
        fails(sql, "42501", /capability not granted/);
      fails(member(ana, `select api.mark_social_share_posting('${shared}','facebook');`), "42501");
      fails(member(ana, "select api.list_social_share_postings(10);"), "42501");
      fails(`set role anon; select api.list_social_share_postings(10);`, "42501");
      // An authenticator code older than 12 hours.
      fails(
        staff(
          admin,
          "select api.list_social_share_postings(10);",
          Math.floor(Date.now() / 1000) - 13 * 3600
        ),
        "42501",
        /second-factor verification expired/
      );
    });

    await check(
      "the list holds 1 to 2000 marks, shares to take down first, then newest first (LIM-F-list_social_share_postings)",
      () => {
        for (const limit of [0, 2001, "null"])
          fails(
            staff(admin, `select api.list_social_share_postings(${limit});`),
            "22023",
            /limit 1 to 2000/
          );
        // An old mark of a post that may no longer be shared comes first.
        const oldGone = randomUUID();
        q(`insert into private.social_share_posting_events(post_id,platform,action,staff_id,recorded_at)
          values('${oldGone}','youtube','posted','${admin.id}',now()-interval '5 years');`);
        const all = list();
        assert.equal(all[0].post_id, oldGone);
        assert.equal(all[0].shareable, false);
        assert.deepEqual(list(admin, 1), [all[0]]);
        const firstShareable = all.findIndex((row) => row.shareable);
        assert.ok(firstShareable > 0);
        assert.ok(all.slice(firstShareable).every((row) => row.shareable));
        for (let i = 1; i < all.length; i++)
          if (all[i - 1].shareable === all[i].shareable)
            assert.ok(all[i - 1].posted_at >= all[i].posted_at);
        // At most 2000 when more are marked; the limit drops shareable posts
        // before any share still to take down.
        const BULK = "2020-02-02 02:02:02+00";
        q(`insert into private.social_share_posting_events(post_id,platform,action,staff_id,recorded_at)
        select gen_random_uuid(),'facebook','posted','${admin.id}','${BULK}'
        from generate_series(1,2001);`);
        const capped = list(admin, 2000);
        assert.equal(capped.length, 2000);
        assert.ok(capped.every((row) => !row.shareable));
        assert.equal(capped[0].post_id, oldGone);
        q(`select set_config('vm.retention','on',false);
          delete from private.social_share_posting_events where recorded_at='${BULK}' or post_id='${oldGone}';`);
        assert.ok(list().some((row) => row.post_id === shared));
      }
    );

    await check("marks cannot be changed or deleted outside retention", () => {
      fails(
        `update private.social_share_posting_events set platform='youtube' where post_id='${shared}';`,
        "23514",
        /append-only/
      );
      fails(
        `delete from private.social_share_posting_events where post_id='${shared}';`,
        "23514",
        /append-only/
      );
      fails("truncate private.social_share_posting_events;", "23514", /append-only/);
    });

    await check("a staff member's account erasure is not blocked and their marks stay", () => {
      const thabo = world.staffUser("postings-thabo", "admin");
      const bheki = verified("postings-bheki");
      accept(bheki);
      const post = q(`select vmtest.live('${bheki.id}');`);
      share(bheki, post, true);
      mark(thabo, post, "facebook");
      q(`set session_replication_role=replica;
        update private.staff_roles set revoked_at=now(),revoked_by='${admin.id}' where user_id='${thabo.id}';
        insert into private.account_closures(user_id,closed_at,evidence_delete_after)
          values('${thabo.id}',now()-interval '31 days',now()+interval '59 days');
        insert into private.account_erasures(user_id,closed_at,erase_after,closed_by)
          values('${thabo.id}',now()-interval '31 days',now()-interval '1 day','member');`);
      const erased = json(`select internal.erase_closed_account('${thabo.id}','staff');`);
      assert.equal(
        q(
          `select erased_at is not null from private.account_erasures where user_id='${thabo.id}';`
        ),
        "t",
        JSON.stringify(erased)
      );
      assert.equal(count(`staff_id='${thabo.id}' and post_id='${post}'`), 1);
      const row = list().find((r) => r.post_id === post);
      assert.equal(row.platform, "facebook");
      assert.equal(row.posted_by_me, false);
      assert.equal(row.posted_by_name, null);
      // The poster's erasure deletes the post; its marks stay to take it down.
      q(`insert into private.account_closures(user_id,closed_at,evidence_delete_after)
          values('${bheki.id}',now()-interval '31 days',now()+interval '59 days');
        insert into private.account_erasures(user_id,closed_at,erase_after,closed_by)
          values('${bheki.id}',now()-interval '31 days',now()-interval '1 day','member');`);
      json(`select internal.erase_closed_account('${bheki.id}','staff');`);
      assert.equal(q(`select count(*) from private.posts where id='${post}';`), "0");
      const after = list().find((r) => r.post_id === post);
      assert.equal(after.public_path, null);
      assert.equal(after.shareable, false);
    });

    await check(
      "retention deletes a share's record 12 months after its removal, never a current mark (LIM-F-retention_social_share-postings)",
      () => {
        const [reposted, takenDown, recent, stillUp] = [
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
        ];
        q(`insert into private.social_share_posting_events(post_id,platform,action,staff_id,recorded_at) values
          ('${reposted}','facebook','posted','${admin.id}',now()-interval '4 years'),
          ('${reposted}','facebook','removed','${admin.id}',now()-interval '3 years'),
          ('${reposted}','facebook','posted','${admin.id}',now()-interval '30 months'),
          ('${takenDown}','youtube','posted','${admin.id}',now()-interval '3 years'),
          ('${takenDown}','youtube','removed','${admin.id}',now()-interval '13 months'),
          ('${recent}','tiktok','posted','${admin.id}',now()-interval '3 years'),
          ('${recent}','tiktok','removed','${admin.id}',now()-interval '11 months'),
          ('${stillUp}','instagram','posted','${admin.id}',now()-interval '6 years');`);
        const deleted = Number(
          q(
            "select set_config('vm.retention','on',false); select internal.retention_social_share(5000);"
          )
            .split("\n")
            .at(-1)
        );
        assert.ok(deleted >= 4, String(deleted));
        // Re-posted after a removal over 12 months ago: the removal and the
        // mark it cleared go; the current mark stays.
        assert.deepEqual(
          json(
            `select jsonb_agg(action) from private.social_share_posting_events where post_id='${reposted}';`
          ),
          ["posted"]
        );
        // Removed over 12 months ago: the whole record goes.
        assert.equal(count(`post_id='${takenDown}'`), 0);
        // Removed less than 12 months ago: the removal and the mark it
        // cleared both stay.
        assert.deepEqual(
          json(
            `select jsonb_agg(action order by recorded_at) from private.social_share_posting_events where post_id='${recent}';`
          ),
          ["posted", "removed"]
        );
        // Still on an account: kept however old.
        assert.equal(count(`post_id='${stillUp}'`), 1);
        assert.ok(count(`post_id='${shared}'`) > 0, "recent marks stay");
        // The daily retention run includes it in its social_share count.
        assert.ok("social_share" in json("select internal.run_retention(100);"));
      }
    );

    const later = steps.slice(index + 1);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep the marks and the commands", () => {
        assert.deepEqual(onAccounts(shared), PLATFORMS);
      });
    }
  }
);
