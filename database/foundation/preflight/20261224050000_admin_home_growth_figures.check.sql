-- Read-only preflight for updates/20261224050000_admin_home_growth_figures.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "admin home growth figures:
-- update not applied" and the roles are "admin". After the update it reads
-- "admin home growth figures: already applied".
do $$begin
  set transaction read only;
end$$;
with wanted(signature,reviewed,applied) as (values
    ('internal.restored_staff_queues()','eeabf5112eaca63d3f0285dbb1e54ac8','2d0edb2b40fe377b4d845586f8d5ca65'),
    ('internal.staff_dashboard_overview()','dc6c8b614ec04dd08a3bfb0006fb4c38','e024d4e74f0eb9d43aa5bfdde179b4e7'),
    ('internal.get_staff_growth_overview()',null,'c60ba5dd23223262644a6d25772f4881'),
    ('api.get_staff_growth_overview()',null,'e5abbd0c1bbb4bd6f5d2609ed79da23b')
), state as (
  select w.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(w.signature)) as body from wanted w
), idx as (
  select to_regclass('private.post_view_days_day_idx') as named
), summary as (
  select bool_and(s.body is not distinct from s.applied) and (select i.named is not null from idx i) as done,
    bool_and(s.body is not distinct from s.reviewed) and (select i.named is null from idx i) as waiting from state s
)
select 'summary' as kind,
  'admin home growth figures: '
    || case when s.done then 'already applied' when s.waiting then 'update not applied' else 'unexpected state' end
    || '; roles that see the figures: ' || coalesce((select string_agg(c.role, ', ' order by c.role)
         from private.staff_capabilities c where c.capability = 'payments:view'), 'none')
    || '; view days recorded: ' || (select count(*) from private.post_view_days) as detail
from summary s
union all
select 'problem', signature || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from state where body is distinct from reviewed and body is distinct from applied
union all
select 'problem', 'post_view_days_day_idx has another definition; do not apply the update' from idx
  where named is not null and pg_catalog.pg_get_indexdef(named) is distinct from
    'CREATE INDEX post_view_days_day_idx ON private.post_view_days USING btree (day)';
