-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.authorize_viewing_selfie(p_case uuid, p_record boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.authorize_viewing_selfie(p_case,p_record)$function$;
alter function api.authorize_viewing_selfie(uuid,boolean) owner to postgres;
revoke all on function api.authorize_viewing_selfie(uuid,boolean) from public;
grant execute on function api.authorize_viewing_selfie(uuid,boolean) to authenticated;
