-- Read-only preflight for updates/20261226024500_posting_route_base.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "posting route base: update
-- not applied". After the update it reads "posting route base: already
-- applied", with every count 0.
do $$begin
  set transaction read only;
end$$;
with needed(signature,reviewed) as (values
    ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f'),
    ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59'),
    ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957')
), added(signature,applied) as (values
    ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131'),
    ('internal.posting_permission_key(uuid,uuid)','d437c15832e65b99960ec82541806b09'),
    ('internal.get_posting_route_settings()','72a5ef13bf7ceb278e159a79ef885359'),
    ('api.get_posting_route_settings()','7d3f11b38cd99488fe02b39765f0ba98'),
    ('internal.set_posting_route_mode(text,text,text)','0b87c6f9ddc81fbd76b54ebc65a65fda'),
    ('api.set_posting_route_mode(text,text,text)','5287c82ad8d38516eb9ea7b2453dea08')
), relied as (
  select n.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(n.signature)) as body from needed n
), new_functions as (
  select a.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(a.signature)) as body from added a
), new_tables as (
  select t.name,to_regclass(t.name) is not null as present from (values('private.posting_route_settings'),
    ('private.posting_route_mode_events'),('private.posting_route_permissions'),
    ('private.posting_route_permission_events')) t(name)
), mode_checks as (
  select count(*) as closed from (values
      ('private.posting_route_settings','posting_route_settings_mode_check','CHECK ((mode = ''off''::text))'),
      ('private.posting_route_mode_events','posting_route_mode_events_to_mode_check','CHECK ((to_mode = ''off''::text))')
    ) v(name,constraint_name,definition)
    join pg_constraint c on c.conrelid=to_regclass(v.name) and c.conname=v.constraint_name
      and pg_get_constraintdef(c.oid)=v.definition
), state as (
  select (select bool_and(r.body is not distinct from r.reviewed) from relied r) as relied_ok,
    (select bool_and(f.body is null) from new_functions f) and (select bool_and(not t.present) from new_tables t) as waiting,
    (select bool_and(f.body is not distinct from f.applied) from new_functions f)
      and (select bool_and(t.present) from new_tables t) and (select m.closed=2 from mode_checks m) as done
)
select 'summary' as kind,
  'posting route base: ' || case when s.relied_ok and s.done then 'already applied'
      when s.relied_ok and s.waiting then 'update not applied' else 'unexpected state' end
    -- The tables exist only after the update, so they are read through
    -- query_to_xml, which runs only on this branch.
    || case when s.done then (select '; settings: '||(xpath('/row/s/text()',x.counts))[1]::text
        ||'; setting changes: '||(xpath('/row/e/text()',x.counts))[1]::text
        ||'; approvals: '||(xpath('/row/p/text()',x.counts))[1]::text
        ||'; approval events: '||(xpath('/row/h/text()',x.counts))[1]::text
      from (select query_to_xml('select (select count(*) from private.posting_route_settings) as s,
          (select count(*) from private.posting_route_mode_events) as e,
          (select count(*) from private.posting_route_permissions) as p,
          (select count(*) from private.posting_route_permission_events) as h',false,true,'') as counts) x)
      else '' end as detail
from state s
union all
select 'problem',r.signature||' is not the reviewed body (md5 '||coalesce(r.body,'missing')||'); do not apply the update'
  from relied r where r.body is distinct from r.reviewed
union all
select 'problem',f.signature||' has another body (md5 '||f.body||'); do not apply the update'
  from new_functions f where f.body is not null and f.body<>f.applied
union all
select 'problem','only part of the update is present, or a later update opened a route' from state s where not s.waiting and not s.done;
