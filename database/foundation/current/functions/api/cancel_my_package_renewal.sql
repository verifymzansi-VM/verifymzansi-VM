-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.cancel_my_package_renewal(p_package_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.cancel_my_package_renewal(p_package_id);
$function$;
alter function api.cancel_my_package_renewal(uuid) owner to postgres;
revoke all on function api.cancel_my_package_renewal(uuid) from public;
grant execute on function api.cancel_my_package_renewal(uuid) to authenticated;
