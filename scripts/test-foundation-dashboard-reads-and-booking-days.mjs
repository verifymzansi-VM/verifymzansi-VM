#!/usr/bin/env node
// Behaviour checks for 20261216180000_dashboard_reads_and_booking_days.sql: the
// Performance read lists every live post of the member (even one with no
// activity) plus any post with activity, and the email history names the post
// or business each email was about (post_id, post_title, check_kind,
// check_outcome), only while that post is the member's own, and a business
// check is never booked on a Sunday or a South African public holiday.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// then reads both functions as signed-in members.
//
//   node --import tsx scripts/test-foundation-dashboard-reads-and-booking-days.mjs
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

const UPDATE = "20261216180000_dashboard_reads_and_booking_days.sql";
const READ = "internal.get_my_post_performance()";
const HISTORY = "internal.list_my_email_history(integer)";
const HOUR = "internal.validate_seen_hour(timestamp with time zone)";
const BODIES = {
  [READ]: ["019c1067ad6e01decd65405c40d9f5d9", "54393c5b9eb63862652a7766674d805c"],
  [HISTORY]: ["af3d191eb50ae6e67a6417269ef39876", "c7310ce9a5665f259c55e4e0bbefe9a7"],
  [HOUR]: ["da1fbf832d3e4a35a447b7ccee82112d", "61c3718e6946b645cacb518637a0f101"],
};
const LABEL = "dashboard reads and booking days";
const NOT_APPLIED =
  /^dashboard reads and booking days: update not applied; owners with more than 10 live posts: \d+$/;
const APPLIED =
  /^dashboard reads and booking days: already applied; owners with more than 10 live posts: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "epe", title: "Dashboard reads and booking days" },
  async ({ database, check, kit, world }) => {
    const { q, json, fails, member, service, steps, index } = kit;
    // 10:00 South African time on the next given ISO weekday (1 Monday .. 7
    // Sunday) within the 30-day window. Skip holidays so the Saturday case
    // always tests a working day, even over Christmas and New Year.
    const nextDay = (isodow) =>
      `(select (d + time '10:00') at time zone 'Africa/Johannesburg' from generate_series(
        (now() at time zone 'Africa/Johannesburg')::date + 2,
        (now() at time zone 'Africa/Johannesburg')::date + 29, interval '1 day') g(d)
        where extract(isodow from d) = ${isodow} and not internal.is_sa_public_holiday(d::date)
        order by d limit 1)`;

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
      end$$;
      create or replace function vmtest.sent_email(p_owner uuid,p_kind text,p_subject uuid) returns uuid
      language sql as $$
        insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key,processed_at)
          values(p_kind,p_subject,p_owner,'vmtest:'||gen_random_uuid(),now()) returning id;
      $$;`);
    const owner = world.user("epe-owner");
    const other = world.user("epe-other");
    // Twelve live posts: more than the 10 the old read returned. One is tapped.
    const mine = Array.from({ length: 12 }, () => q(`select vmtest.live_event('${owner.id}');`));
    const theirs = q(`select vmtest.live_event('${other.id}');`);
    json(
      service(
        `select api.record_post_activity(array['${mine[0]}']::uuid[],array['whatsapp_taps']::text[],null,null);`
      )
    );
    const performance = (user) => json(member(user, "select api.get_my_post_performance();"));
    const history = (user) => json(member(user, "select api.list_my_email_history(20);")).items;

    // A business check notice about the owner's first post, a post email about
    // their second, and one email that names the other member's post.
    const checkId =
      q(`insert into private.evidence_cases(subject_id,kind) values('${owner.id}','business')
      returning id;`);
    q(`insert into private.frontend_business_checks(id,business_id,owner_id,kind)
      values('${checkId}','${mine[0]}','${owner.id}','cipc');`);
    const noticeEvent = q(`select gen_random_uuid();`);
    q(`insert into private.business_check_notices(event_id,check_id,outcome)
      values('${noticeEvent}','${checkId}','approved');`);
    const checkMail = q(
      `select vmtest.sent_email('${owner.id}','business_check_update','${noticeEvent}');`
    );
    const postMail = q(
      `select vmtest.sent_email('${owner.id}','post_expiry_reminder','${mine[1]}');`
    );
    const foreignMail = q(`select vmtest.sent_email('${owner.id}','post_expired','${theirs}');`);
    const otherKind = q(`select vmtest.sent_email('${owner.id}','account_warning','${mine[2]}');`);

    await check(
      "before the update: the reviewed bodies; 10 posts at most; no email details",
      () => {
        for (const [signature, [reviewed]] of Object.entries(BODIES))
          assert.equal(functionBodyMd5(kit, signature), reviewed);
        assert.deepEqual(
          performance(owner).top_posts.map((r) => r.post_id),
          [mine[0]]
        );
        const item = history(owner).find((r) => r.id === postMail);
        assert.equal(item.post_title, undefined);
      }
    );

    const steps2 = { label: LABEL, notApplied: NOT_APPLIED, applied: APPLIED };
    await checkPreflightBeforeApply(kit, database, check, {
      ...steps2,
      signatures: Object.keys(BODIES),
      rows: 2,
    });
    await applyAndProveRollback(kit, database, check, steps2);

    await check("the update's bodies; owners, grants and security unchanged", () => {
      const facts = json(`select jsonb_object_agg(p.oid::regprocedure::text, jsonb_build_object(
          'md5', md5(replace(p.prosrc, E'\\r\\n', E'\\n')), 'owner', pg_get_userbyid(p.proowner),
          'definer', p.prosecdef, 'acl', coalesce(p.proacl::text, '')))
        from pg_proc p where p.oid in (${Object.keys(BODIES)
          .map((signature) => `'${signature}'::regprocedure`)
          .join(",")});`);
      for (const [signature, [, updated]] of Object.entries(BODIES)) {
        const fact = facts[signature];
        assert.equal(fact.md5, updated, signature);
        assert.equal(fact.owner, "postgres");
        // The booking hour check is a plain helper; the two reads run as definer.
        assert.equal(fact.definer, signature !== HOUR);
        if (signature !== HOUR) assert.match(fact.acl, /authenticated=X\/postgres/);
      }
      assert.equal(functionBodyMd5(kit, READ), BODIES[READ][1]);
    });

    await check("every live post is listed, the tapped one first; only the member's own", () => {
      const rows = performance(owner).top_posts;
      assert.equal(rows.length, 12);
      assert.equal(rows[0].post_id, mine[0]);
      assert.deepEqual(new Set(rows.map((r) => r.post_id)), new Set(mine));
      const quiet = rows.find((r) => r.post_id === mine[5]);
      assert.equal(quiet.views, 0);
      assert.equal(quiet.contacts, 0);
      assert.deepEqual(
        performance(other).top_posts.map((r) => r.post_id),
        [theirs]
      );
    });

    await check("emails name the member's own post and the business check outcome", () => {
      const items = history(owner);
      const byId = Object.fromEntries(items.map((r) => [r.id, r]));
      assert.equal(byId[checkMail].post_id, mine[0]);
      assert.match(byId[checkMail].post_title, /^Fixture event /);
      assert.equal(byId[checkMail].check_kind, "cipc");
      assert.equal(byId[checkMail].check_outcome, "approved");
      assert.equal(byId[postMail].post_id, mine[1]);
      assert.equal(byId[postMail].check_kind, null);
      // Another member's post is never named; nor is a kind not about a post.
      assert.equal(byId[foreignMail].post_id, null);
      assert.equal(byId[foreignMail].post_title, null);
      assert.equal(byId[otherKind].post_id, null);
      assert.deepEqual(history(other), []);
    });

    await check("a Sunday or a public holiday is refused; a working day is not", () => {
      assert.match(
        fails(`select internal.validate_seen_hour(${nextDay(7)});`, "22023"),
        /choose a future working day/
      );
      q(`select internal.validate_seen_hour(${nextDay(6)});`);
      const holidays = json(`select jsonb_agg(d::date order by d) from generate_series(
        date '2027-01-01', date '2027-12-31', interval '1 day') d
        where internal.is_sa_public_holiday(d::date);`);
      // 2027: Human Rights Day is a Sunday (Monday off), Easter is 28 March,
      // Women's Day is a Monday; Christmas is a Saturday and Goodwill a Sunday
      // (the 27th off).
      assert.deepEqual(holidays, [
        "2027-01-01",
        "2027-03-21",
        "2027-03-22",
        "2027-03-26",
        "2027-03-29",
        "2027-04-27",
        "2027-05-01",
        "2027-06-16",
        "2027-08-09",
        "2027-09-24",
        "2027-12-16",
        "2027-12-25",
        "2027-12-26",
        "2027-12-27",
      ]);
      assert.equal(q(`select internal.is_sa_public_holiday(date '2026-04-03');`), "t");
      assert.equal(q(`select internal.is_sa_public_holiday(date '2026-04-06');`), "t");
      assert.equal(q(`select internal.is_sa_public_holiday(date '2026-04-07');`), "f");
      // Only the database's own functions may call it.
      assert.equal(
        q(
          `select coalesce(proacl::text,'') from pg_proc where oid='internal.is_sa_public_holiday(date)'::regprocedure;`
        ),
        "{postgres=X/postgres}"
      );
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
