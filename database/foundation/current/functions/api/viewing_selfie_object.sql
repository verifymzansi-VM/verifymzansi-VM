-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.viewing_selfie_object(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$select internal.viewing_selfie_object(p_case,p_artifact)$function$;
alter function api.viewing_selfie_object(uuid,uuid) owner to postgres;
revoke all on function api.viewing_selfie_object(uuid,uuid) from public;
grant execute on function api.viewing_selfie_object(uuid,uuid) to service_role;
