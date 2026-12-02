-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.record_withheld_video_move(p_object_id uuid, p_claim_token uuid, p_moved boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.record_withheld_video_move(p_object_id, p_claim_token, p_moved)
$function$;
alter function api.record_withheld_video_move(uuid,uuid,boolean) owner to postgres;
revoke all on function api.record_withheld_video_move(uuid,uuid,boolean) from public;
grant execute on function api.record_withheld_video_move(uuid,uuid,boolean) to service_role;
