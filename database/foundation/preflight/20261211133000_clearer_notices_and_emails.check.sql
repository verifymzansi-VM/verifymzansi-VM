-- Read-only preflight for updates/20261211133000_clearer_notices_and_emails.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether the five functions the update replaces have their
-- reviewed bodies and the outbox and notification kind checks are the
-- reviewed ones (update not applied), or everything is the update's (already
-- applied), and counts:
-- - "business check notices": business check notices in the bell (those made
--   before the update keep the general wording);
-- - "rejected post emails": post_rejected and post_changes_rejected emails in
--   the outbox (always 0 before the update).
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    coalesce((select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)),
      'absent') as body
  from (values
    ('internal.claim_supported_notification_outbox(text[],integer)',
      '42ae45458ea73d1a02da1817d2476306', '1f2ebe5b0d3f4a9a282bde0fb3f1e95c'),
    ('internal.notify_member_of_outbox_event()',
      '70fa6485fc415af7ad8120a8698a08fe', 'e1b87b506ce413c862bd794bef4e3725'),
    ('internal.notify_frontend_business_check()',
      '5efb7f8b5ac8b062492d64397a34b1a4', '66ce11088c892e7405f2ddde3e899d6b'),
    ('internal.notify_post_moderation()',
      '910884e45c0034cb341a553c92276833', '0043150d7481865cad2a91f51ca61c49'),
    ('internal.list_my_frontend_notices(integer,boolean,timestamp with time zone)',
      '41bfd244490705f170915168499d2951', 'c48c7fc88183a3da3b8bafbca1541f61')
  ) v(sig, reviewed, updated)
  union all
  select v.name, v.reviewed, v.updated,
    coalesce((select md5(pg_get_constraintdef(c.oid)) from pg_constraint c
      where c.conrelid = v.tab::regclass and c.conname = v.name), 'absent')
  from (values
    ('private.outbox_events', 'outbox_events_kind_check', '62e46ec6d8c9df7ae1cbdb9e47994af5', 'abc8d23c94394c2d302aef842ae22d40'),
    ('private.notifications', 'notifications_kind_check', '390502489306216b90c491f66daca54c', '7fac0b3eee7c6f51e499b041f176c699')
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
  'clearer notices: '
    || case when s.applied then 'already applied'
         when s.absent then 'update not applied'
         else 'unexpected state' end
    || '; business check notices: '
    || (select count(*) from private.notifications n where n.kind = 'business_check_update')
    || '; rejected post emails: '
    || (select count(*) from private.outbox_events o where o.kind in ('post_rejected', 'post_changes_rejected')) as detail
from state s
union all
select kind, detail from problems;
