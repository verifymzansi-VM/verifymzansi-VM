-- Reviewed rollback for updates/20261226024500_posting_route_base.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. A website release that calls the
-- posting route commands needs the update: deploy a release without them
-- first, then run this. It drops the update's commands, readers and tables and
-- removes its capabilities. It refuses (55000) once anything was recorded: an
-- approval, a history entry or a setting other than off. Those records are
-- kept, so fix forward instead.
begin;
set local lock_timeout='5s';

do $$begin
  if to_regclass('private.posting_route_settings') is null or to_regclass('private.posting_route_mode_events') is null
    or to_regclass('private.posting_route_permissions') is null
    or to_regclass('private.posting_route_permission_events') is null then
    raise exception 'rollback precondition: the posting route base update is not applied' using errcode='55000';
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
