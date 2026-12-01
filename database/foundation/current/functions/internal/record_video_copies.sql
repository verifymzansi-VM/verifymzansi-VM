-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_video_copies(p_object_id uuid, p_claim_token uuid, p_light boolean, p_converted boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects;
begin
  if p_object_id is null or p_claim_token is null or p_light is null or p_converted is null then
    raise exception 'copy result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  -- Removed while it was copied: nothing is recorded and the caller deletes
  -- what it stored (the clean-up may already have run).
  if obj.state <> 'ready' then return false; end if;
  update private.media_objects set
      light_key = case when p_light then obj.object_key || '.light.mp4' end,
      converted_key = case when p_converted then obj.object_key || '.hd.mp4' end,
      copied_at = statement_timestamp(), copy_token = null, copy_lease_until = null
    where id = obj.id;
  return true;
end;
$function$;
alter function internal.record_video_copies(uuid,uuid,boolean,boolean) owner to postgres;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean) from public;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean) to service_role;
