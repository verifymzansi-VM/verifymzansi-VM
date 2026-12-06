-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.list_shareable_posts(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.list_shareable_posts(p_limit);
$function$;
alter function api.list_shareable_posts(integer) owner to postgres;
revoke all on function api.list_shareable_posts(integer) from public;
grant execute on function api.list_shareable_posts(integer) to authenticated;
