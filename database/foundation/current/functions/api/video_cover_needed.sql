-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.video_cover_needed(p_object_id uuid, p_claim_token uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.video_cover_needed(p_object_id, p_claim_token)
$function$;
alter function api.video_cover_needed(uuid,uuid) owner to postgres;
revoke all on function api.video_cover_needed(uuid,uuid) from public;
grant execute on function api.video_cover_needed(uuid,uuid) to service_role;
