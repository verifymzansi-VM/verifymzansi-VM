-- Read-only preflight for updates/20261212062533_taps_by_post.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "taps by post: update not applied". After
-- the update it reads "taps by post: already applied". The count shows how
-- many posts have taps recorded in the last 30 days.
do $$begin
  set transaction read only;
end$$;
with body as (
  select (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
    where p.oid = to_regprocedure('internal.get_my_post_performance()')) as md5
)
select 'summary' as kind,
  'taps by post: '
    || case b.md5 when '51583684b5062015fb7106e550f3c3a7' then 'already applied'
         when '878af98d80deaf44d148e4f10bcf580a' then 'update not applied'
         else 'unexpected state' end
    || '; posts with taps in the last 30 days: ' || (select count(distinct a.post_id)
         from private.post_activity_days a
         where a.day >= (statement_timestamp() at time zone 'Africa/Johannesburg')::date - 29
           and a.whatsapp_taps + a.phone_taps + a.website_taps + a.directions_taps + a.booking_taps
             + a.ticket_taps > 0)
    as detail
from body b
union all
select 'problem', 'internal.get_my_post_performance() is neither the reviewed body nor the update''s (md5 '
    || coalesce(b.md5, 'missing') || '); do not apply the update'
  from body b where b.md5 is distinct from '878af98d80deaf44d148e4f10bcf580a' and b.md5 is distinct from '51583684b5062015fb7106e550f3c3a7';
