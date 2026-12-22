-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.get_frontend_staff_live_posts(p_area text, p_query text DEFAULT NULL::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.get_frontend_staff_live_posts(p_area,p_query,p_page)$function$;
alter function api.get_frontend_staff_live_posts(text,text,integer) owner to postgres;
revoke all on function api.get_frontend_staff_live_posts(text,text,integer) from public;
grant execute on function api.get_frontend_staff_live_posts(text,text,integer) to authenticated;
