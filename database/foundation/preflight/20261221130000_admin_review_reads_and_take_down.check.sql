-- Read-only preflight for updates/20261221130000_admin_review_reads_and_take_down.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "admin review reads and take down:
-- update not applied". After the update it reads "admin review reads and take down:
-- already applied".
do $$begin
  set transaction read only;
end$$;
with state as (
  select
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.cost_usage()')) as cost,
    num_nonnulls(to_regprocedure('api.get_frontend_staff_seller_facts(uuid[])'),
      to_regprocedure('api.get_frontend_staff_live_posts(text,text,integer)'),
      to_regprocedure('api.take_down_frontend_post(uuid,integer,text)')) as commands
)
select 'summary' as kind,
  'admin review reads and take down: '
    || case when s.cost = '8dc32f6700c1608c1e8bde27a7e37bd2' and s.commands = 3 then 'already applied'
         when s.cost = '724791e37c6dc91b5e0704f27377f77f' and s.commands = 0 then 'update not applied'
         else 'unexpected state' end
    || '; live posts: ' || (select count(*) from private.posts p where p.status = 'live')
    as detail
from state s
union all
select 'problem', 'internal.cost_usage() is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.cost, 'missing') || '); do not apply the update'
  from state s where s.cost is distinct from '724791e37c6dc91b5e0704f27377f77f' and s.cost is distinct from '8dc32f6700c1608c1e8bde27a7e37bd2'
union all
select 'problem', 'the ' || a.metric || ' limit is neither the Free plan''s nor the Pro plan''s (' || coalesce(a.free_quantity::text, 'none')
    || '); the update leaves it as it is'
  from private.cost_allowances a
  join (values ('database_bytes', 524288000, 8589934592), ('monthly_active_users', 50000, 100000), ('database_egress_month', 5368709120, 268435456000)) l (metric, free, pro)
    on l.metric = a.metric
  where a.free_quantity is null or a.free_quantity not in (l.free, l.pro);
