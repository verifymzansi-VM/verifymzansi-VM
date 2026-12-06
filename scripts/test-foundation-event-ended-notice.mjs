#!/usr/bin/env node
// Behaviour checks for 20261205222536_event_ended_notice.sql: an event the
// minute clean-up deletes because it has ended tells its owner "your event has
// ended" (outbox and bell kind event_ended) instead of the generic "Post
// deleted"; every other deletion keeps post_deleted.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Posts are written as the posting flow leaves them (as the database
// owner); time is moved by shifting an event's end and a draft's last change.
// The minute job runs api.run_post_lifecycle and the email job claims through
// api.claim_supported_notification_outbox, both as `service_role`. No email is
// sent.
//
// It checks the read-only preflight and the update's refusals (drifted bodies,
// a drifted kind check, a premature rollback), applies the update, proves
// apply -> rollback -> apply returns the same fingerprints, then: an ended
// live event is deleted with one event_ended email and one event_ended bell
// notice (subject only, no post link) and no post_deleted; an idle draft is
// still deleted with post_deleted; an event that has not ended is kept; the
// email job claims event_ended with its recipient; the claim takes 35 kinds;
// the rollback refuses once an event_ended notice is recorded; who may run the
// commands is unchanged. Any later updates are applied at the end.
//
//   node --import tsx scripts/test-foundation-event-ended-notice.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { assertClaimKinds, CLAIM } from "./lib/foundation-outbox-notice-checks.mjs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261205222536_event_ended_notice.sql";
const NOTIFY = "internal.notify_member_of_outbox_event()";
const LIFECYCLE = "internal.run_post_lifecycle(integer)";
// [reviewed md5, this update's md5]
const BODIES = {
  [CLAIM]: ["3c728ba9c201a832a98bf030fce1e692", "9fcd14913cb3c2c214b7b4c7eb88c296"],
  [NOTIFY]: ["d05128b61979c38b64b79f94f4d78fa1", "70fa6485fc415af7ad8120a8698a08fe"],
  [LIFECYCLE]: ["9496376abcf65c764efe02d4971bba5e", "12100a6294f9277df802cb15f5137941"],
};
const LABEL = "event ended notice";
// Literal patterns for the preflight summary (one ended event waiting, no
// event ended notice yet).
const NOT_APPLIED =
  /^event ended notice: update not applied; ended events waiting: 1; event ended notices: 0$/;
const ALREADY_APPLIED =
  /^event ended notice: already applied; ended events waiting: 1; event ended notices: 0$/;
const COMMANDS = [
  "api.run_post_lifecycle(integer)",
  "api.claim_supported_notification_outbox(text[],integer)",
];

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "ended", title: "Event ended notice" },
  async ({ database, check, kit, world }) => {
    const { q, json, fails, service, steps, index, preflight } = kit;
    // A live event of `owner` starting in 20 days, with a cover image and the
    // form contact channel, as the posting flow leaves an approved one.
    q(`create function vmtest.live_event(p_owner uuid) returns uuid language plpgsql as $$
      declare pid uuid:=gen_random_uuid(); cover uuid:=gen_random_uuid(); begin
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(cover,p_owner,'image','media/'||cover,1024,1024,encode(sha256(convert_to(cover::text,'UTF8')),'hex'),
            'image/jpeg',800,600,'ready');
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
            join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
            order by a.key limit 1),'Fixture event '||left(pid::text,8),
            'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.event_details(post_id,starts_at,ends_at,timezone)
          values(pid,date_trunc('milliseconds',now()+interval '20 days'),
            date_trunc('milliseconds',now()+interval '21 days'),'Africa/Johannesburg');
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
        insert into private.post_media(post_id,object_id,purpose,position) values(pid,cover,'cover',0);
        update private.posts set status='live',published_at=now()-interval '1 hour',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
        return pid;
      end$$;`);
    const liveEvent = (owner) => q(`select vmtest.live_event('${owner.id}');`);
    /** The event ended a moment ago (its deletion date follows its end). */
    const ends = (id) =>
      q(`update private.event_details set starts_at=date_trunc('milliseconds',clock_timestamp()-interval '2 hours'),
          ends_at=date_trunc('milliseconds',clock_timestamp()-interval '1 millisecond') where post_id='${id}';`);
    /** A draft listing last changed 61 days ago (due for idle deletion). */
    const idleDraft = (owner) => {
      const id = world.post(owner, "listing", "market");
      q(`set session_replication_role=replica;
        update private.posts set content_updated_at=now()-interval '61 days',status_changed_at=now()-interval '61 days'
          where id='${id}';
        set session_replication_role=origin;`);
      return id;
    };
    const job = () => json(service("select api.run_post_lifecycle(500);"));
    const exists = (id) =>
      q(`select exists(select 1 from private.posts where id='${id}');`) === "t";
    const outbox = (id) =>
      json(`select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'key',dedupe_key) order by kind),'[]')
        from private.outbox_events where subject_id='${id}';`);
    const bell = (owner, id) =>
      json(`select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'post',post_id) order by kind),'[]')
        from private.notifications where account_id='${owner.id}' and subject_id='${id}';`);

    // ------------------------------------------------------------ before
    const early = world.user("ended-early");
    const earlyEvent = liveEvent(early);
    ends(earlyEvent);
    const grants = executeGrants(json, COMMANDS);
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: ALREADY_APPLIED,
      rows: 2,
    });
    await check("a drifted kind check is refused", () => {
      for (const [table, name] of [
        ["private.outbox_events", "outbox_events_kind_check"],
        ["private.notifications", "notifications_kind_check"],
      ]) {
        applySteps(database, [{ label: `${LABEL} rollback`, sql: kit.rollbackSql }]);
        const live = q(
          `select pg_get_constraintdef(oid) from pg_constraint where conrelid='${table}'::regclass and conname='${name}';`
        );
        q(`alter table ${table} drop constraint ${name};
          alter table ${table} add constraint ${name} check (kind <> '');`);
        const rows = preflight();
        assert.ok(rows[0][1].startsWith(`${LABEL}: unexpected state;`), rows[0][1]);
        assert.ok(rows[1][1].startsWith(`${name} is neither the reviewed body`), rows[1][1]);
        assert.ok(fails(kit.step.sql, "55000").includes(`${LABEL} precondition`));
        q(`alter table ${table} drop constraint ${name};
          alter table ${table} add constraint ${name} ${live};`);
        assert.match(preflight()[0][1], NOT_APPLIED);
        applySteps(database, [kit.step]);
        assert.match(preflight()[0][1], ALREADY_APPLIED);
      }
    });

    // ------------------------------------------------------------ after
    const thandi = world.user("ended-thandi");
    const event = liveEvent(thandi);
    const comingEvent = liveEvent(thandi);
    const draft = idleDraft(thandi);
    ends(event);
    await check("an ended event is deleted with an event ended notice, not post deleted", () => {
      job();
      for (const id of [earlyEvent, event]) assert.equal(exists(id), false, id);
      assert.deepEqual(outbox(event), [{ kind: "event_ended", key: `event_ended:${event}` }]);
      assert.deepEqual(outbox(earlyEvent), [
        { kind: "event_ended", key: `event_ended:${earlyEvent}` },
      ]);
      // The bell names the deleted event as subject only (no post link).
      assert.deepEqual(bell(thandi, event), [{ kind: "event_ended", post: null }]);
      assert.deepEqual(bell(early, earlyEvent), [{ kind: "event_ended", post: null }]);
    });
    await check("an idle draft is still deleted with post deleted; a coming event is kept", () => {
      assert.equal(exists(draft), false);
      // The same run also queued its 45-day warning (step 2) before deleting it.
      const notWarning = (rows) => rows.filter((r) => r.kind !== "draft_deletion_warning");
      assert.deepEqual(notWarning(outbox(draft)), [
        { kind: "post_deleted", key: `post_deleted:${draft}` },
      ]);
      assert.deepEqual(notWarning(bell(thandi, draft)), [{ kind: "post_deleted", post: null }]);
      assert.equal(exists(comingEvent), true);
      assert.deepEqual(outbox(comingEvent), []);
      job();
      assert.equal(
        q(`select count(*) from private.outbox_events where subject_id='${event}';`),
        "1",
        "a later run queues nothing more"
      );
    });
    await check("the email job claims event_ended with the owner's address", () => {
      const claimed = json(
        service("select api.claim_supported_notification_outbox(array['event_ended'],50);")
      );
      const mine = claimed.find((item) => item.subject_id === event);
      assert.ok(mine, JSON.stringify(claimed));
      assert.equal(mine.kind, "event_ended");
      assert.equal(mine.recipient, thandi.email);
      assert.equal(mine.post_id, null);
    });
    await check("the claim takes 35 kinds", () => assertClaimKinds(kit, 35));
    await check("the rollback refuses once an event ended notice is recorded", () => {
      assert.match(fails(kit.rollbackSql, "55000"), /event ended notices were already recorded/);
    });
    await check("who may run the commands is unchanged", () => {
      assert.deepEqual(executeGrants(json, COMMANDS), grants);
      for (const signature of [CLAIM, NOTIFY, LIFECYCLE])
        assert.equal(
          q(`select proowner::regrole::text from pg_proc where oid='${signature}'::regprocedure;`),
          "postgres"
        );
    });

    applySteps(database, steps.slice(index + 1));
  }
);
