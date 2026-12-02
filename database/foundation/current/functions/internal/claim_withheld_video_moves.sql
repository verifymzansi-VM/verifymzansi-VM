-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.claim_withheld_video_moves(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb := '[]'::jsonb; obj record;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  for obj in
    with on_hold as (
      select hm.object_id from private.frontend_content_hold_media hm
        join private.frontend_content_holds h on h.id = hm.hold_id
        where h.released_at is null
      union
      select pm.object_id from private.frontend_content_holds h
        join private.posts p on p.id = h.post_id or p.edit_of = h.post_id
        join private.post_media pm on pm.post_id = p.id
        where h.released_at is null)
    select m.id, m.object_key, m.light_key is not null as light, internal.video_is_held(m) as held,
      w.wanted
    from private.media_objects m
    cross join lateral (select m.id in (select object_id from on_hold)
      and not exists (select 1 from private.post_media pm
        join private.public_eligible_posts e on e.id = pm.post_id
        where pm.object_id = m.id) as wanted) w
    where m.kind = 'video' and m.state = 'ready'
      and coalesce(m.withheld_move_until, '-infinity'::timestamptz) <= statement_timestamp()
      and not (m.copy_token is not null and m.copy_lease_until > statement_timestamp())
      and (m.withheld_move_until is not null or (m.withheld_at is null) = w.wanted)
    order by m.withheld_move_until nulls first, m.created_at limit p_limit
    for update of m skip locked
  loop
    update private.media_objects set withheld_move_until = statement_timestamp() + interval '10 minutes'
      where id = obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id', obj.id,
      'object_key', obj.object_key, 'move', case when obj.wanted then 'withhold' else 'restore' end,
      'light', obj.light, 'held', obj.held));
  end loop;
  return rows;
end;
$function$;
alter function internal.claim_withheld_video_moves(integer) owner to postgres;
revoke all on function internal.claim_withheld_video_moves(integer) from public;
grant execute on function internal.claim_withheld_video_moves(integer) to service_role;
