-- Reviewed rollback for updates/20261226024500_posting_route_base.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. A website release that calls the
-- posting route commands needs the update: deploy a release without them
-- first, then run this. It drops the update's commands, readers and tables and
-- removes its capabilities. It refuses (55000) once anything was recorded: an
-- approval, a history entry or a setting other than off. Those records are
-- kept, so fix forward instead. It also refuses once a later change relies on
-- the base: one of its six functions has another body, or another function
-- names a posting route object.
begin;
set local lock_timeout='5s';

do $$
declare body record; dependants text;
begin
  if to_regclass('private.posting_route_settings') is null or to_regclass('private.posting_route_mode_events') is null
    or to_regclass('private.posting_route_permissions') is null
    or to_regclass('private.posting_route_permission_events') is null then
    raise exception 'rollback precondition: the posting route base update is not applied' using errcode='55000';
  end if;
  for body in select * from (values
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131'),
      ('internal.posting_permission_key(uuid,uuid)','fc183bc653418c022105aee875f664b3'),
      ('internal.get_posting_route_settings()','72a5ef13bf7ceb278e159a79ef885359'),
      ('api.get_posting_route_settings()','7d3f11b38cd99488fe02b39765f0ba98'),
      ('internal.set_posting_route_mode(text,text,text)','274644f8773d0ae8b50e10e1eeaa37f0'),
      ('api.set_posting_route_mode(text,text,text)','5287c82ad8d38516eb9ea7b2453dea08')
    ) v(signature,own) loop
    if (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(body.signature))
        is distinct from body.own then
      raise exception 'rollback precondition: % is not the body of this update; fix forward',body.signature
        using errcode='55000';
    end if;
  end loop;
  -- Postgres does not record which functions a function body calls.
  select string_agg(p.oid::regprocedure::text,', ' order by p.oid::regprocedure::text) into dependants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in('api','internal','private','public')
      and coalesce(pg_get_function_sqlbody(p.oid),p.prosrc) ~* 'posting_route|posting_permission_key'
      and p.oid not in(select to_regprocedure(v.signature)::oid from (values
        ('internal.posting_route_mode(text)'),
        ('internal.posting_permission_key(uuid,uuid)'),
        ('internal.get_posting_route_settings()'),
        ('api.get_posting_route_settings()'),
        ('internal.set_posting_route_mode(text,text,text)'),
        ('api.set_posting_route_mode(text,text,text)')
      ) v(signature));
  if dependants is not null then
    raise exception 'rollback precondition: other functions use the posting route base: %; fix forward',dependants
      using errcode='55000';
  end if;
  -- Nothing may be recorded between the check and the drop.
  lock table private.posting_route_settings,private.posting_route_mode_events,private.posting_route_permissions,
    private.posting_route_permission_events in access exclusive mode;
  if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_permission_events)
    or exists(select 1 from private.posting_route_mode_events)
    or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
    raise exception 'rollback precondition: posting route records exist; keep them and fix forward' using errcode='55000';
  end if;
end$$;

drop function api.set_posting_route_mode(text,text,text);
drop function api.get_posting_route_settings();
drop function internal.set_posting_route_mode(text,text,text);
drop function internal.get_posting_route_settings();
drop function internal.posting_permission_key(uuid,uuid);
drop function internal.posting_route_mode(text);
drop table private.posting_route_permission_events;
drop table private.posting_route_permissions;
drop table private.posting_route_mode_events;
drop table private.posting_route_settings;

delete from private.staff_capabilities
  where capability in('posting_route:configure','posting_route:review','posting_route:decide');

commit;
