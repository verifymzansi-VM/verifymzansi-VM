-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.take_down_frontend_post(p_post uuid, p_expected_revision integer, p_reason text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.take_down_frontend_post(p_post,p_expected_revision,p_reason)$function$;
alter function api.take_down_frontend_post(uuid,integer,text) owner to postgres;
revoke all on function api.take_down_frontend_post(uuid,integer,text) from public;
grant execute on function api.take_down_frontend_post(uuid,integer,text) to authenticated;
