-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.manage_viewing_line(p_phone text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.manage_viewing_line(p_phone,p_enabled)$function$;
alter function api.manage_viewing_line(text,boolean) owner to postgres;
revoke all on function api.manage_viewing_line(text,boolean) from public;
grant execute on function api.manage_viewing_line(text,boolean) to authenticated;
