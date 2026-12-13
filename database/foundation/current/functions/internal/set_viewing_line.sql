-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.set_viewing_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  new.caller_phone:=null;
  if new.seen_method='video' and new.scheduled_for is not null then
    select phone into new.caller_phone from private.viewing_lines where verifier=new.assigned_to for share;
    if not found then raise exception 'verifier unavailable' using errcode='PT409';end if;
  end if;
  return new;
end$function$;
alter function internal.set_viewing_line() owner to postgres;
revoke all on function internal.set_viewing_line() from public;
