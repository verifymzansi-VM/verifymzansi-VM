-- Read-only preflight for updates/20261205222536_event_ended_notice.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether internal.claim_supported_notification_outbox,
-- internal.notify_member_of_outbox_event and internal.run_post_lifecycle have
-- their reviewed bodies and the outbox and notification kind checks are the
-- reviewed ones (update not applied), or everything is the update's (already
-- applied), and counts:
-- - "ended events waiting": events whose end has passed that the minute
--   clean-up has not deleted yet (each gets an event ended notice when it is
--   deleted after the update);
-- - "event ended notices": event_ended emails in the outbox (always 0 before
--   the update).
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    coalesce((select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)),
      'absent') as body
  from (values
    ('internal.claim_supported_notification_outbox(text[],integer)',
      '3c728ba9c201a832a98bf030fce1e692', '9fcd14913cb3c2c214b7b4c7eb88c296'),
    ('internal.notify_member_of_outbox_event()',
      'd05128b61979c38b64b79f94f4d78fa1', '70fa6485fc415af7ad8120a8698a08fe'),
    ('internal.run_post_lifecycle(integer)',
      '9496376abcf65c764efe02d4971bba5e', '12100a6294f9277df802cb15f5137941')
  ) v(sig, reviewed, updated)
  union all
  select v.name, v.reviewed, v.updated,
    coalesce((select md5(pg_get_constraintdef(c.oid)) from pg_constraint c
      where c.conrelid = v.tab::regclass and c.conname = v.name), 'absent')
  from (values
    ('private.outbox_events', 'outbox_events_kind_check', '47df7c5c19ea652b8320983c6fe35f07', '62e46ec6d8c9df7ae1cbdb9e47994af5'),
    ('private.notifications', 'notifications_kind_check', '50d8c2f3eef60a8b5ad32f0463bdb2e7', '390502489306216b90c491f66daca54c')
  ) v(tab, name, reviewed, updated)
),
state as (
  select bool_and(body = reviewed) as absent, bool_and(body = updated) as applied from bodies
),
problems as (
  select 'problem' as kind,
    sig || ' is neither the reviewed body nor the update''s (md5 ' || body || '); do not apply the update' as detail
  from bodies where body <> reviewed and body <> updated
)
select 'summary' as kind,
  'event ended notice: '
    || case when s.applied then 'already applied'
         when s.absent then 'update not applied'
         else 'unexpected state' end
    || '; ended events waiting: '
    || (select count(*) from private.posts p where p.kind = 'event' and p.edit_of is null
         and p.status not in ('expired', 'sold', 'archived')
         and exists(select 1 from private.event_details e where e.post_id = p.id and e.ends_at <= statement_timestamp()))
    || '; event ended notices: '
    || (select count(*) from private.outbox_events o where o.kind = 'event_ended') as detail
from state s
union all
select kind, detail from problems;
