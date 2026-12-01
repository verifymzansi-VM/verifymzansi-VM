-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.get_staff_house_slots()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_staff_house_slots();
$function$;
alter function api.get_staff_house_slots() owner to postgres;
revoke all on function api.get_staff_house_slots() from public;
grant execute on function api.get_staff_house_slots() to authenticated;
