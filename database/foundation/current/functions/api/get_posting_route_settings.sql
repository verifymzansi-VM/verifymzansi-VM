-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.get_posting_route_settings()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_posting_route_settings();
$function$;
alter function api.get_posting_route_settings() owner to postgres;
revoke all on function api.get_posting_route_settings() from public;
grant execute on function api.get_posting_route_settings() to authenticated;
