-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.video_copy_claim(p_object_id uuid, p_claim_token uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select m.object_key from private.media_objects m
  where m.id = p_object_id and m.kind = 'video' and m.state = 'ready'
    and m.copy_token = p_claim_token and m.copy_lease_until > statement_timestamp()
$function$;
alter function internal.video_copy_claim(uuid,uuid) owner to postgres;
revoke all on function internal.video_copy_claim(uuid,uuid) from public;
grant execute on function internal.video_copy_claim(uuid,uuid) to service_role;
