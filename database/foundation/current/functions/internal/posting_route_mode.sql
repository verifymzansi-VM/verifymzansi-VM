-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_mode(p_route text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select coalesce((select s.mode from private.posting_route_settings s where s.route=p_route),'off');
$function$;
alter function internal.posting_route_mode(text) owner to postgres;
revoke all on function internal.posting_route_mode(text) from public;
