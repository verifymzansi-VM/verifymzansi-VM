-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_withheld_video_move(p_object_id uuid, p_claim_token uuid, p_moved boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects;
begin
  if p_object_id is null or p_claim_token is null or p_moved is null then
    raise exception 'move result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'move claim not found' using errcode = 'PT409';
  end if;
  update private.media_objects set copy_token = null, copy_lease_until = null,
      withheld_at = case when not p_moved then withheld_at
        when withheld_at is null then statement_timestamp() end
    where id = obj.id;
  return jsonb_build_object('status', case when not p_moved then 'released'
    when obj.withheld_at is null then 'withheld' else 'restored' end);
end;
$function$;
alter function internal.record_withheld_video_move(uuid,uuid,boolean) owner to postgres;
revoke all on function internal.record_withheld_video_move(uuid,uuid,boolean) from public;
grant execute on function internal.record_withheld_video_move(uuid,uuid,boolean) to service_role;
