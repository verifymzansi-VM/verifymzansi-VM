-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.claim_withheld_video_moves(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready'
      and not (m.copy_token is not null and m.copy_lease_until > statement_timestamp())
      and (m.withheld_at is not null or m.id in (
        select hm.object_id from private.frontend_content_hold_media hm
          join private.frontend_content_holds h on h.id = hm.hold_id
          where h.released_at is null
        union all
        select pm.object_id from private.frontend_content_holds h
          join private.posts p on p.id = h.post_id or p.edit_of = h.post_id
          join private.post_media pm on pm.post_id = p.id
          where h.released_at is null))
      and (m.withheld_at is null) = internal.video_withheld_wanted(m.id)
    order by m.created_at limit p_limit
    for update of m skip locked
  loop
    token := pg_catalog.gen_random_uuid();
    update private.media_objects set copy_token = token,
        copy_lease_until = statement_timestamp() + interval '10 minutes'
      where id = obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id', obj.id,
      'object_key', obj.object_key, 'claim_token', token,
      'move', case when obj.withheld_at is null then 'withhold' else 'restore' end,
      'light', obj.light_key is not null, 'held', internal.video_is_held(obj)));
  end loop;
  return rows;
end;
$function$;
alter function internal.claim_withheld_video_moves(integer) owner to postgres;
revoke all on function internal.claim_withheld_video_moves(integer) from public;
grant execute on function internal.claim_withheld_video_moves(integer) to service_role;
