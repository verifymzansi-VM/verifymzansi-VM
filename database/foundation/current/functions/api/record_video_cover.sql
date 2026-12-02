-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.record_video_cover(p_object_id uuid, p_claim_token uuid, p_cover_key text, p_size integer, p_sha256 text, p_width integer, p_height integer)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.record_video_cover(p_object_id, p_claim_token, p_cover_key, p_size, p_sha256,
    p_width, p_height)
$function$;
alter function api.record_video_cover(uuid,uuid,text,integer,text,integer,integer) owner to postgres;
revoke all on function api.record_video_cover(uuid,uuid,text,integer,text,integer,integer) from public;
grant execute on function api.record_video_cover(uuid,uuid,text,integer,text,integer,integer) to service_role;
