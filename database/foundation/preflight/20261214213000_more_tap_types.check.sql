-- Read-only preflight for updates/20261214213000_more_tap_types.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "more tap types: update not applied".
-- After the update it reads "more tap types: already applied".
do $$begin
  set transaction read only;
end$$;
with state as (
  select
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.record_post_activity(uuid[],text[],uuid,uuid)')) as rec,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.get_my_post_performance()')) as perf,
    (select count(*) from pg_attribute a
      where a.attrelid = to_regclass('private.post_activity_days')
        and a.attname in ('order_taps', 'app_taps', 'social_taps') and not a.attisdropped) as columns
)
select 'summary' as kind,
  'more tap types: '
    || case
         when s.rec = '7ee5e2cea6c350c94c26ef9047928501' and s.perf = '019c1067ad6e01decd65405c40d9f5d9' and s.columns = 3 then 'already applied'
         when s.rec = 'e91d4d7ff65461c7d2d599edb5a9ffb5' and s.perf = '51583684b5062015fb7106e550f3c3a7' and s.columns = 0 then 'update not applied'
         else 'unexpected state' end
    || '; posts with taps in the last 30 days: ' || (select count(distinct a.post_id)
         from private.post_activity_days a
         where a.day >= (statement_timestamp() at time zone 'Africa/Johannesburg')::date - 29
           and a.whatsapp_taps + a.phone_taps + a.website_taps + a.directions_taps + a.booking_taps
             + a.ticket_taps > 0)
    as detail
from state s
union all
select 'problem', 'internal.record_post_activity(uuid[],text[],uuid,uuid) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.rec, 'missing') || '); do not apply the update'
  from state s where s.rec is distinct from 'e91d4d7ff65461c7d2d599edb5a9ffb5' and s.rec is distinct from '7ee5e2cea6c350c94c26ef9047928501'
union all
select 'problem', 'internal.get_my_post_performance() is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.perf, 'missing') || '); do not apply the update'
  from state s where s.perf is distinct from '51583684b5062015fb7106e550f3c3a7' and s.perf is distinct from '019c1067ad6e01decd65405c40d9f5d9'
union all
select 'problem', 'private.post_activity_days has ' || s.columns
    || ' of the three new counters; do not apply the update'
  from state s where s.columns not in (0, 3);
