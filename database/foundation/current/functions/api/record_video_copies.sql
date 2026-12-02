-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.record_video_copies(p_object_id uuid, p_claim_token uuid, p_light boolean, p_converted boolean, p_outcome text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.record_video_copies(p_object_id, p_claim_token, p_light, p_converted, p_outcome)
$function$;
alter function api.record_video_copies(uuid,uuid,boolean,boolean,text) owner to postgres;
revoke all on function api.record_video_copies(uuid,uuid,boolean,boolean,text) from public;
grant execute on function api.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;
