-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_withheld_video_move(p_object_id uuid, p_move text, p_moved boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_object_id is null or p_move is null or p_move not in ('withhold', 'restore')
      or p_moved is null then
    raise exception 'move result required' using errcode = '22023';
  end if;
  update private.media_objects m set
      withheld_at = case when not p_moved then m.withheld_at
        when p_move = 'withhold' then coalesce(m.withheld_at, statement_timestamp()) end,
      withheld_move_until = case when not p_moved then statement_timestamp() + interval '30 minutes' end
    where m.id = p_object_id and m.kind = 'video' and m.withheld_move_until is not null;
  if not found then
    raise exception 'move claim not found' using errcode = 'PT409';
  end if;
  return jsonb_build_object('status', case when not p_moved then 'failed'
    when p_move = 'withhold' then 'withheld' else 'restored' end);
end;
$function$;
alter function internal.record_withheld_video_move(uuid,text,boolean) owner to postgres;
revoke all on function internal.record_withheld_video_move(uuid,text,boolean) from public;
grant execute on function internal.record_withheld_video_move(uuid,text,boolean) to service_role;
