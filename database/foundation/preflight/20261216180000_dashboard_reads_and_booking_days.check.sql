-- Read-only preflight for updates/20261216180000_dashboard_reads_and_booking_days.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "dashboard reads and booking days: update not
-- applied". After the update it reads "dashboard reads and booking days: already
-- applied".
do $$begin
  set transaction read only;
end$$;
with state as (
  select
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.get_my_post_performance()')) as perf,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.list_my_email_history(integer)')) as mail,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.validate_seen_hour(timestamp with time zone)')) as hour,
    to_regprocedure('internal.is_sa_public_holiday(date)') is not null as holiday
)
select 'summary' as kind,
  'dashboard reads and booking days: '
    || case
         when s.perf = '54393c5b9eb63862652a7766674d805c' and s.mail = 'c7310ce9a5665f259c55e4e0bbefe9a7'
           and s.hour = '61c3718e6946b645cacb518637a0f101' and s.holiday then 'already applied'
         when s.perf = '019c1067ad6e01decd65405c40d9f5d9' and s.mail = 'af3d191eb50ae6e67a6417269ef39876'
           and s.hour = 'da1fbf832d3e4a35a447b7ccee82112d' and not s.holiday then 'update not applied'
         else 'unexpected state' end
    || '; owners with more than 10 live posts: ' || (select count(*) from (select p.owner_id
         from private.posts p join private.post_search_documents d on d.post_id = p.id
         where d.is_visible and p.edit_of is null group by p.owner_id having count(*) > 10) x)
    as detail
from state s
union all
select 'problem', 'internal.get_my_post_performance() is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.perf, 'missing') || '); do not apply the update'
  from state s where s.perf is distinct from '019c1067ad6e01decd65405c40d9f5d9' and s.perf is distinct from '54393c5b9eb63862652a7766674d805c'
union all
select 'problem', 'internal.list_my_email_history(integer) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.mail, 'missing') || '); do not apply the update'
  from state s where s.mail is distinct from 'af3d191eb50ae6e67a6417269ef39876' and s.mail is distinct from 'c7310ce9a5665f259c55e4e0bbefe9a7'
union all
select 'problem', 'internal.validate_seen_hour(timestamp with time zone) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.hour, 'missing') || '); do not apply the update'
  from state s where s.hour is distinct from 'da1fbf832d3e4a35a447b7ccee82112d' and s.hour is distinct from '61c3718e6946b645cacb518637a0f101';
