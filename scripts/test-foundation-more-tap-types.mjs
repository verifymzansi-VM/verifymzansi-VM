#!/usr/bin/env node
// Behaviour checks for 20261214213000_more_tap_types.sql: taps on "Order
// online", "Get the app" and social links are counted (order_taps, app_taps,
// social_taps) with the same rules as the other taps, and the Performance page
// read returns them (last_30_days order_click, app_click, social_click;
// top_posts[].taps order, app, social; each post's contacts total).
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// then records and reads taps.
//
//   node --import tsx scripts/test-foundation-more-tap-types.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261214213000_more_tap_types.sql";
const RECORD = "internal.record_post_activity(uuid[],text[],uuid,uuid)";
const READ = "internal.get_my_post_performance()";
const BODIES = {
  [RECORD]: ["e91d4d7ff65461c7d2d599edb5a9ffb5", "7ee5e2cea6c350c94c26ef9047928501"],
  [READ]: ["51583684b5062015fb7106e550f3c3a7", "019c1067ad6e01decd65405c40d9f5d9"],
};
const LABEL = "more tap types";
const NOT_APPLIED =
  /^more tap types: update not applied; posts with taps in the last 30 days: \d+$/;
const APPLIED = /^more tap types: already applied; posts with taps in the last 30 days: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "mtt", title: "More tap types" },
  async ({ database, check, kit, world }) => {
    const { q, json, fails, member, service, steps, index } = kit;

    // A live event (public until it ends) for each of two members.
    q(`create or replace function vmtest.media(p_owner uuid) returns uuid language plpgsql as $$
      declare oid uuid:=gen_random_uuid(); begin
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(oid,p_owner,'image','media/'||oid,1024,1024,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
        return oid;
      end$$;
      create or replace function vmtest.live_event(p_owner uuid) returns uuid language plpgsql as $$
      declare pid uuid:=gen_random_uuid(); begin
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
            join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
            order by a.key limit 1),'Fixture event '||left(pid::text,8),'A synthetic description long enough for every rule.',
            'gp','gp_johannesburg');
        insert into private.event_details(post_id,starts_at,ends_at,timezone)
          values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),
            'Africa/Johannesburg');
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
        insert into private.post_media(post_id,object_id,purpose,position) values(pid,vmtest.media(p_owner),'cover',0);
        update private.posts set status='live',published_at=now()-interval '2 days',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
        perform internal.write_post_projection(pid);
        return pid;
      end$$;`);
    const owner = world.user("mtt-owner");
    const other = world.user("mtt-other");
    const mine = q(`select vmtest.live_event('${owner.id}');`);
    const theirs = q(`select vmtest.live_event('${other.id}');`);
    const texts = (list) => `array[${list.map((m) => `'${m}'`).join(",")}]::text[]`;
    const record = (post, metrics, account = null) =>
      service(
        `select api.record_post_activity(array[${metrics.map(() => `'${post}'`).join(",")}]::uuid[],${texts(metrics)},null,${account ? `'${account.id}'` : "null"});`
      );
    const performance = (user) => json(member(user, "select api.get_my_post_performance();"));
    const NEW = ["order_taps", "app_taps", "social_taps"];

    await check("before the update: the reviewed bodies; the new taps are refused", () => {
      for (const [signature, [reviewed]] of Object.entries(BODIES))
        assert.equal(functionBodyMd5(kit, signature), reviewed);
      for (const metric of NEW) assert.match(fails(record(mine, [metric]), "22023"), /invalid/);
      json(record(mine, ["whatsapp_taps", "phone_taps"]));
      const before = performance(owner);
      assert.equal(before.top_posts[0].contacts, 2);
      assert.equal(before.last_30_days.order_click, undefined);
    });

    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: Object.keys(BODIES),
      notApplied: NOT_APPLIED,
      rows: 2,
    });

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("the update's bodies; owners, grants and security unchanged", () => {
      for (const [signature, [, updated]] of Object.entries(BODIES)) {
        assert.equal(functionBodyMd5(kit, signature), updated);
        const fn = json(
          `select jsonb_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'acl',coalesce(proacl::text,'')) from pg_proc where oid='${signature}'::regprocedure;`
        );
        assert.equal(fn.owner, "postgres");
        assert.equal(fn.definer, true);
      }
      assert.match(
        q(`select proacl::text from pg_proc where oid='${READ}'::regprocedure;`),
        /authenticated=X\/postgres/
      );
      assert.match(
        q(`select proacl::text from pg_proc where oid='${RECORD}'::regprocedure;`),
        /service_role=X\/postgres/
      );
    });

    await check("order, app and social taps are counted, once per call, never by the owner", () => {
      // Twice in one call counts once; the owner's own taps never count.
      json(record(mine, ["order_taps", "order_taps", "app_taps", "social_taps"]));
      json(record(mine, ["order_taps"]));
      json(record(mine, ["order_taps", "app_taps", "social_taps"], owner));
      json(record(theirs, ["social_taps"]));
      const day =
        json(`select to_jsonb(a) from private.post_activity_days a where a.post_id='${mine}'
        and a.day=(now() at time zone 'Africa/Johannesburg')::date;`);
      assert.equal(day.order_taps, 2);
      assert.equal(day.app_taps, 1);
      assert.equal(day.social_taps, 1);
      assert.match(
        fails(
          `update private.post_activity_days set app_taps=-1 where post_id='${mine}';`,
          "23514"
        ),
        /post_activity_days_counts_check/
      );
    });

    await check("the Performance page reads them; a member sees only their own posts", () => {
      const after = performance(owner);
      assert.equal(after.last_30_days.order_click, 2);
      assert.equal(after.last_30_days.app_click, 1);
      assert.equal(after.last_30_days.social_click, 1);
      assert.equal(after.last_30_days.whatsapp_click, 1);
      const [row] = after.top_posts;
      assert.equal(row.post_id, mine);
      assert.equal(row.contacts, 6);
      assert.deepEqual(row.taps, {
        whatsapp: 1,
        phone: 1,
        website: 0,
        directions: 0,
        booking: 0,
        tickets: 0,
        order: 2,
        app: 1,
        social: 1,
      });
      const seen = performance(other);
      assert.deepEqual(
        seen.top_posts.map((r) => r.post_id),
        [theirs]
      );
      assert.equal(seen.last_30_days.social_click, 1);
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
