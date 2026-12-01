-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_video_copies(p_object_id uuid, p_claim_token uuid, p_light boolean, p_converted boolean, p_outcome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects;
begin
  if p_object_id is null or p_claim_token is null or p_light is null or p_converted is null
      or p_outcome is null or p_outcome not in ('done', 'busy', 'failed')
      or (p_outcome <> 'done' and (p_light or p_converted)) then
    raise exception 'copy result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  if obj.state <> 'ready' then
    update private.media_objects set copy_token = null, copy_lease_until = null where id = obj.id;
    return jsonb_build_object('status', 'removed', 'object_key', obj.object_key);
  end if;
  if p_outcome = 'done' then
    update private.media_objects set
        light_key = case when p_light then obj.object_key || '.light.mp4' end,
        converted_key = case when p_converted then obj.object_key || '.hd.mp4' end,
        copied_at = statement_timestamp(), copy_token = null, copy_lease_until = null
      where id = obj.id;
    return jsonb_build_object('status', 'recorded', 'object_key', obj.object_key);
  end if;
  update private.media_objects set copy_token = null,
      copy_lease_until = case when p_outcome = 'busy' or copy_attempt >= 3 then null
        else statement_timestamp() + case when copy_attempt >= 2 then interval '2 hours'
          else interval '30 minutes' end end,
      copy_attempt = case when p_outcome = 'busy' then greatest(copy_attempt - 1, 0) else copy_attempt end
    where id = obj.id;
  return jsonb_build_object('object_key', obj.object_key, 'status',
    case when p_outcome = 'busy' then 'released' when obj.copy_attempt >= 3 then 'gave_up' else 'failed' end);
end;
$function$;
alter function internal.record_video_copies(uuid,uuid,boolean,boolean,text) owner to postgres;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) from public;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;
