-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.find_staff_account(p_query text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.find_staff_account(p_query);
$function$;
alter function api.find_staff_account(text) owner to postgres;
revoke all on function api.find_staff_account(text) from public;
grant execute on function api.find_staff_account(text) to authenticated;
