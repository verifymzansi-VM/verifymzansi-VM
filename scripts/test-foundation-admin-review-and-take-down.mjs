#!/usr/bin/env node
// Behaviour checks for 20261221130000_admin_review_reads_and_take_down.sql: the
// cost overview counts today's views, likes and SMS codes; a reviewer sees the
// seller's facts only for posts they hold; staff find live posts by title,
// seller or number; and a take-down hides the post with a notice and an appeal,
// never for the staff member's own post, and only someone else restores it.
//
// Replays database/foundation into the throwaway, network-less Postgres 17
// container of the SQL lint gate.
//
//   node --import tsx scripts/test-foundation-admin-review-and-take-down.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const LABEL = "admin review reads and take down";
const NOT_APPLIED = /^admin review reads and take down: update not applied; live posts: \d+$/;
const APPLIED = /^admin review reads and take down: already applied; live posts: \d+$/;
const REASON = "This post breaks the prohibited items rule.";

await runTwoAdminUpdateCheck(
  {
    update: "20261221130000_admin_review_reads_and_take_down.sql",
    label: "art",
    title: "Admin review and take-down",
  },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, member, staff, steps, index } = kit;
    // A live event: shown without a paid slot.
    q(`create function vmtest.live_event(p_owner uuid,p_title text) returns uuid language plpgsql as $$
      declare pid uuid:=gen_random_uuid(); oid uuid:=gen_random_uuid(); begin
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(oid,p_owner,'image','media/'||oid,1024,1024,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
            join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
            order by a.key limit 1),p_title,'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.event_details(post_id,starts_at,ends_at,timezone)
          values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),
            'Africa/Johannesburg');
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
        insert into private.post_media(post_id,object_id,purpose,position) values(pid,oid,'cover',0);
        update private.posts set status='live',published_at=now()-interval '2 days',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
        perform internal.write_post_projection(pid);
        return pid;
      end$$;`);
    const event = (owner, title) => q(`select vmtest.live_event('${owner.id}','${title}');`);
    const seller = world.verified("art-seller", admin);
    const other = world.verified("art-other", admin);
    const moderator = world.staffUser("art-moderator", "moderator");
    const governor = world.staffUser("art-governor", "governor");
    const market = event(seller, "Soweto night market");
    const jazz = event(other, "Durban jazz day");

    const steps2 = { label: LABEL, notApplied: NOT_APPLIED, applied: APPLIED };
    await checkPreflightBeforeApply(kit, database, check, {
      ...steps2,
      signatures: ["internal.cost_usage()"],
      rows: 2,
    });
    await applyAndProveRollback(kit, database, check, steps2);

    await check("only signed-in staff may run the three commands", () => {
      const grants = executeGrants(json, [
        "api.get_frontend_staff_seller_facts(uuid[])",
        "api.get_frontend_staff_live_posts(text,text,integer)",
        "api.take_down_frontend_post(uuid,integer,text)",
      ]);
      for (const [command, grant] of Object.entries(grants))
        assert.deepEqual(grant, { anon: false, authenticated: true, service_role: false }, command);
      for (const sql of [
        `select api.get_frontend_staff_seller_facts(array['${market}']::uuid[]);`,
        "select api.get_frontend_staff_live_posts('tourism_events');",
        `select api.take_down_frontend_post('${market}',1,'${REASON}');`,
      ])
        fails(member(seller, sql), "42501");
    });

    await check("the Supabase limits read as the Pro plan", () => {
      const limits = () =>
        q(`select string_agg(metric||'='||free_quantity,' ' order by metric) from private.cost_allowances
           where metric in ('database_bytes','monthly_active_users','database_egress_month');`);
      assert.equal(
        limits(),
        "database_bytes=8589934592 database_egress_month=268435456000 monthly_active_users=100000"
      );
    });

    await check("today's views, likes and SMS codes are counted, 0 without a row", () => {
      const used = () => {
        const lines = json(staff(admin, "select api.staff_cost_overview();")).lines;
        return ["post_views_counted", "post_likes_new", "sms_codes_day"].map(
          (metric) => lines.find((line) => line.metric === metric).used
        );
      };
      q("delete from private.post_view_salts; delete from private.sms_code_days;");
      assert.deepEqual(used(), ["0", "0", "0"]);
      q(`insert into private.post_view_salts(day,salt,views,likes)
          select (now() at time zone 'Africa/Johannesburg')::date-d,decode(repeat('ab',32),'hex'),12+d*100,3+d*100
            from generate_series(0,1) d;
         insert into private.sms_code_days(day,sent)
          select (now() at time zone 'Africa/Johannesburg')::date-d,7+d*100 from generate_series(0,1) d;`);
      assert.deepEqual(used(), ["12", "3", "7"]);
      // The daily commands raise these alarms themselves.
      q("update private.sms_code_days set sent=499; select internal.check_cost_alarms();");
      assert.equal(
        q("select count(*) from private.cost_alarms where metric='sms_codes_day';"),
        "0"
      );
    });

    await check("seller facts: only for posts the reviewer holds", () => {
      const waiting = world.post(seller, "listing", "market");
      q(`set session_replication_role=replica;
         update private.posts set status='pending_moderation',submitted_at=now() where id='${waiting}';
         insert into private.moderation_log(post_id,staff_id,decision,post_revision,reason)
           values('${market}','${admin.id}','reject',1,'Fixture'),('${market}','${admin.id}','approve',2,null);
         insert into private.reports(post_id,subject_account_id,category,description,reporter_id,reporter_ip_hmac)
           values('${market}','${seller.id}','scam','Fixture report text','${other.id}',repeat('a',43));
         insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source,recorded_at)
           values('${waiting}','${seller.id}',true,'v1','posting-v9','create_form',now()-interval '1 hour'),
             ('${waiting}','${seller.id}',false,'v1','posting-v9','dashboard',now());`);
      const facts = (who) =>
        json(
          staff(
            who,
            `select api.get_frontend_staff_seller_facts(array['${waiting}','${market}']::uuid[]);`
          )
        ).items;
      assert.deepEqual(facts(moderator), []);
      // The existing one-item claim the drawer now uses.
      json(staff(admin, `select api.claim_queue_item('post','${waiting}');`));
      const [item, ...rest] = facts(admin);
      assert.deepEqual(rest, []);
      assert.ok(Date.parse(item.joined_at));
      delete item.joined_at;
      assert.deepEqual(item, {
        post_id: waiting,
        id_check: "none",
        live_posts: 1,
        rejections: 1,
        open_reports: 1,
        upheld_reports: 0,
        restrictions: 0,
        social_share: false,
      });
      assert.deepEqual(facts(admin2), []);
      // LIM-SQL-seller-facts-posts
      const many = Array.from({ length: 26 }, () => `'${randomUUID()}'`).join(",");
      fails(
        staff(admin, `select api.get_frontend_staff_seller_facts(array[${many}]::uuid[]);`),
        "22023"
      );
    });

    const list = (who, area, query, page = 1) =>
      json(
        staff(
          who,
          `select api.get_frontend_staff_live_posts('${area}',${query ? `'${query}'` : "null"},${page});`
        )
      );
    const ids = (answer) => answer.items.map((item) => item.id).sort();

    await check("live posts: by area, title, seller or number; pages of 25", () => {
      assert.deepEqual(ids(list(moderator, "tourism_events")), [market, jazz].sort());
      assert.deepEqual(ids(list(moderator, "market")), []);
      assert.deepEqual(ids(list(moderator, "tourism_events", " NIGHT ")), [market]);
      assert.deepEqual(ids(list(moderator, "tourism_events", jazz)), [jazz]);
      assert.deepEqual(ids(list(moderator, "tourism_events", "%")), []);
      const [found] = list(moderator, "tourism_events", "night").items;
      assert.equal(found.open_reports, 1);
      assert.equal(found.mine, false);
      assert.ok(!("owner_id" in found));
      q(`update private.profiles set display_name='Zanele Khumalo' where account_id='${seller.id}';
         insert into private.profiles(account_id,display_name) values('${seller.id}','Zanele Khumalo')
           on conflict(account_id) do nothing;`);
      assert.deepEqual(ids(list(moderator, "tourism_events", "khumalo")), [market]);
      // The full first name is not public, so it finds nothing.
      assert.deepEqual(ids(list(moderator, "tourism_events", "zanele")), []);
      for (let i = 0; i < 26; i += 1) event(other, `Paged event ${i}`);
      const first = list(moderator, "tourism_events", "paged");
      const second = list(moderator, "tourism_events", "paged", 2);
      assert.deepEqual([first.total, first.items.length, second.items.length], [26, 25, 1]);
      assert.equal(new Set([...ids(first), ...ids(second)]).size, 26);
      // LIM-SQL-live-posts-page-size is checked above, LIM-SQL-live-posts-search here.
      staff(
        moderator,
        `select api.get_frontend_staff_live_posts('market','${"x".repeat(100)}',10000);`
      );
      const long = `'market','${"x".repeat(101)}'`;
      for (const args of ["'nowhere'", "null", "'market',null,0", "'market',null,10001", long])
        fails(staff(moderator, `select api.get_frontend_staff_live_posts(${args});`), "22023");
    });

    const revision = (post) => Number(q(`select revision from private.posts where id='${post}';`));
    const take = (who, post, reason = REASON, rev = revision(post)) =>
      staff(who, `select api.take_down_frontend_post('${post}',${rev},'${reason}');`);

    await check(
      "take down: refused for moderators, own or self-reported posts, stale views",
      () => {
        fails(take(moderator, market), "42501");
        fails(take(governor, market, "Too short"), "22023");
        fails(take(governor, market, REASON, revision(market) + 1), "PT409");
        fails(take(governor, randomUUID(), REASON, 1), "PT409");
        assert.match(
          fails(take(admin, event(admin, "Own event")), "42501"),
          /independent_reviewer_required/
        );
        q(`set session_replication_role=replica;
         insert into private.reports(post_id,subject_account_id,category,description,reporter_id,reporter_ip_hmac)
           values('${jazz}','${other.id}','scam','Fixture report text','${governor.id}',repeat('b',43));`);
        assert.match(fails(take(governor, jazz), "42501"), /independent_reviewer_required/);
        assert.equal(q("select count(*) from private.frontend_content_holds;"), "0");
      }
    );

    await check(
      "take down: hidden at once, notice, appeal, audit; a repeat answers the same",
      () => {
        const rev = revision(market);
        const done = json(take(governor, market, REASON, rev));
        assert.equal(done.status, "taken_down");
        assert.equal(json(take(governor, market, REASON, rev)).hold_id, done.hold_id);
        assert.equal(
          q(`select p.status||' '||p.status_reason||' '||d.is_visible from private.posts p
          join private.post_search_documents d on d.post_id=p.id where p.id='${market}';`),
          "paused staff_hidden false"
        );
        assert.deepEqual(ids(list(governor, "tourism_events", "night")), []);
        assert.equal(
          q(`select count(*) from private.notifications where account_id='${seller.id}'
          and kind='content_hidden' and subject_id='${done.hold_id}';`),
          "1"
        );
        assert.equal(
          q(`select kind||' '||active||' '||appealable from private.frontend_appealable_actions
          where id='${done.hold_id}';`),
          "content_hidden true true"
        );
        const audit = json(
          staff(admin, `select api.get_frontend_staff_audit_page('{"target":"${market}"}');`)
        ).items.filter((item) => item.action === "post_taken_down");
        assert.equal(audit.length, 1);
        assert.equal(audit[0].reason, REASON);
        assert.equal(audit[0].actor_id, governor.id);
      }
    );

    await check("only someone else restores it", () => {
      const hold = q(
        `select id from private.frontend_content_holds where post_id='${market}' and released_at is null;`
      );
      const release = (who) =>
        staff(who, "select 1;").replace("set role authenticated;\nselect 1;", "") +
        `select internal.release_frontend_content_hold('${hold}',1,'Reviewed again: the post is fine.');`;
      fails(release(governor), "42501");
      assert.equal(json(release(admin)).restored, true);
      assert.equal(q(`select status from private.posts where id='${market}';`), "live");
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
