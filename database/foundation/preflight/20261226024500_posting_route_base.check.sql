-- Read-only preflight for updates/20261226024500_posting_route_base.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "posting route base: update
-- not applied". After the update it reads "posting route base: already
-- applied", with every count 0. It looks at the functions, capabilities, the
-- "off" checks, triggers, unique indexes, row security and grants; the
-- fingerprint comparison covers every other detail of the tables.
do $$begin
  set transaction read only;
end$$;
with needed(signature,reviewed) as (values
    ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f'),
    ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59'),
    ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957')
), added(signature,applied) as (values
    ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131'),
    ('internal.posting_permission_key(uuid,uuid)','fc183bc653418c022105aee875f664b3'),
    ('internal.get_posting_route_settings()','72a5ef13bf7ceb278e159a79ef885359'),
    ('api.get_posting_route_settings()','7d3f11b38cd99488fe02b39765f0ba98'),
    ('internal.set_posting_route_mode(text,text,text)','274644f8773d0ae8b50e10e1eeaa37f0'),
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
), capabilities as (
  select v.*,c.requires_recent_mfa as stored from (values
      ('admin','posting_route:configure',true),('admin','posting_route:review',false),
      ('governor','posting_route:review',false),('moderator','posting_route:review',false),
      ('admin','posting_route:decide',true),('governor','posting_route:decide',true)
    ) v(role,capability,recent)
    left join private.staff_capabilities c on c.role=v.role and c.capability=v.capability
), parts(part,ok) as (
  select 'the capability '||c.capability||' of '||c.role,c.stored is not distinct from c.recent from capabilities c
  union all
  select 'the trigger '||v.name,exists(select 1 from pg_trigger t where t.tgrelid=to_regclass(v.on_table)
      and t.tgname=v.name and t.tgenabled='O' and pg_get_triggerdef(t.oid)=v.definition)
    from (values
      ('private.posting_route_mode_events','posting_route_mode_events_append_only',
        'CREATE TRIGGER posting_route_mode_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_mode_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard()'),
      ('private.posting_route_mode_events','posting_route_mode_events_no_truncate',
        'CREATE TRIGGER posting_route_mode_events_no_truncate BEFORE TRUNCATE ON private.posting_route_mode_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard()'),
      ('private.posting_route_permission_events','posting_route_permission_events_append_only',
        'CREATE TRIGGER posting_route_permission_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_permission_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard()'),
      ('private.posting_route_permission_events','posting_route_permission_events_no_truncate',
        'CREATE TRIGGER posting_route_permission_events_no_truncate BEFORE TRUNCATE ON private.posting_route_permission_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard()')
    ) v(on_table,name,definition)
  union all
  select 'the unique index '||v.name,exists(select 1 from pg_index i where i.indexrelid=to_regclass('private.'||v.name)
      and i.indisvalid and i.indisunique and pg_get_indexdef(i.indexrelid)=v.definition)
    from (values
      ('posting_route_permissions_address_open_idx',
        'CREATE UNIQUE INDEX posting_route_permissions_address_open_idx ON private.posting_route_permissions USING btree (city_id, address_key) WHERE ((ended_at IS NULL) AND (address_key IS NOT NULL))'),
      ('posting_route_permissions_company_open_idx',
        'CREATE UNIQUE INDEX posting_route_permissions_company_open_idx ON private.posting_route_permissions USING btree (registration_number) WHERE ((ended_at IS NULL) AND (registration_number IS NOT NULL))'),
      ('posting_route_permissions_owner_open_idx',
        'CREATE UNIQUE INDEX posting_route_permissions_owner_open_idx ON private.posting_route_permissions USING btree (owner_id) WHERE (ended_at IS NULL)'),
      ('posting_route_permissions_route_key_key',
        'CREATE UNIQUE INDEX posting_route_permissions_route_key_key ON private.posting_route_permissions USING btree (route_key)')
    ) v(name,definition)
  union all
  select 'row security of '||t.name,coalesce((select c.relrowsecurity from pg_class c where c.oid=to_regclass(t.name)),false)
    from new_tables t
  union all
  select 'the grants of '||t.name,not exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
      where coalesce(has_table_privilege(r.role,to_regclass(t.name),'select,insert,update,delete,truncate,references,trigger'),true)
        or coalesce(has_any_column_privilege(r.role,to_regclass(t.name),'select,insert,update,references'),true))
    from new_tables t
  union all
  select 'the grants of '||a.signature,not exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
      where has_function_privilege(r.role,to_regprocedure(a.signature),'execute')
        is distinct from (r.role='authenticated' and a.signature not like 'internal.posting!_%' escape '!'))
    from added a
), state as (
  select (select bool_and(r.body is not distinct from r.reviewed) from relied r) as relied_ok,
    (select bool_and(f.body is null) from new_functions f) and (select bool_and(not t.present) from new_tables t) as waiting,
    (select bool_and(f.body is not distinct from f.applied) from new_functions f)
      and (select bool_and(t.present) from new_tables t) and (select m.closed=2 from mode_checks m)
      and (select bool_and(x.ok) from parts x) as done,
    (select bool_and(f.body is not null) from new_functions f) and (select bool_and(t.present) from new_tables t) as complete,
    exists(select 1 from capabilities c where c.stored<>c.recent) as changed_capability
)
select 'summary' as kind,
  'posting route base: ' || case when s.relied_ok and s.done then 'already applied'
      when s.relied_ok and s.waiting and not s.changed_capability then 'update not applied' else 'unexpected state' end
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
select 'problem',x.part||' is missing or changed' from parts x,state s where s.complete and not x.ok
union all
select 'problem','the capability '||c.capability||' of '||c.role||' exists with another setting; do not apply the update'
  from capabilities c,state s where not s.complete and c.stored<>c.recent
union all
select 'problem','a later update replaced a check that allows only off' from mode_checks m,state s
  where s.complete and m.closed<>2
union all
select 'problem','only part of the update is present' from state s where not s.waiting and not s.complete;
