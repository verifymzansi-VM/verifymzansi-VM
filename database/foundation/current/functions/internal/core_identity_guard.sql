-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.core_identity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- B4: a member removed from a package team hands the posts they hold in the
  -- package to its owner (internal.manage_plan_member sets vm.post_owner_move
  -- to '<member>:<owner>' for that move only); nothing else may change.
  if new.owner_id is distinct from old.owner_id
      and coalesce(pg_catalog.current_setting('vm.post_owner_move', true), '') = old.owner_id::text||':'||new.owner_id::text
      and (new.id,new.kind,new.area) is not distinct from (old.id,old.kind,old.area) then
    return new;
  end if;
  if (new.id,new.owner_id,new.kind,new.area) is distinct from (old.id,old.owner_id,old.kind,old.area) then
    raise exception 'post identity is immutable' using errcode='23514';
  end if;
  return new;
end;
$function$;
alter function internal.core_identity_guard() owner to postgres;
revoke all on function internal.core_identity_guard() from public;
