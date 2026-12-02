-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_video_cover(p_object_id uuid, p_claim_token uuid, p_cover_key text, p_size integer, p_sha256 text, p_width integer, p_height integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects; cover uuid; linked integer;
begin
  if p_object_id is null or p_claim_token is null
      or p_cover_key is null or p_cover_key !~ '^media/[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
      or p_size is null or p_size not between 1 and 5242880
      or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
      or p_width is null or p_width not between 1 and 1080
      or p_height is null or p_height not between 1 and 1080 then
    raise exception 'cover picture required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or internal.video_copy_claim(p_object_id, p_claim_token) is null then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  -- The posts are locked, then checked again, before anything is created.
  perform 1 from private.posts p join private.post_media pm on pm.post_id = p.id
    where pm.object_id = obj.id and pm.purpose = 'video' order by p.id for update of p;
  if not exists (select 1 from private.post_media pm join private.posts p on p.id = pm.post_id
      where pm.object_id = obj.id and pm.purpose = 'video' and p.status <> 'live'
        and not exists (select 1 from private.post_media x where x.post_id = p.id and x.purpose in ('cover', 'gallery'))
        and not exists (select 1 from private.posts e where e.edit_of = p.id)) then
    return jsonb_build_object('status', 'not_needed');
  end if;
  insert into private.media_objects (owner_id, kind, object_key, declared_bytes, size_bytes, sha256, mime,
      width, height, state)
    values (obj.owner_id, 'image', p_cover_key, p_size, p_size, p_sha256, 'image/jpeg', p_width, p_height, 'ready')
    returning id into cover;
  insert into private.post_media (post_id, object_id, purpose, position, focal_x, focal_y)
    select distinct p.id, cover, 'cover', 0, 0.5, 0.5
    from private.post_media pm join private.posts p on p.id = pm.post_id
    where pm.object_id = obj.id and pm.purpose = 'video' and p.status <> 'live'
      and not exists (select 1 from private.post_media x where x.post_id = p.id and x.purpose in ('cover', 'gallery'))
      and not exists (select 1 from private.posts e where e.edit_of = p.id);
  get diagnostics linked = row_count;
  return jsonb_build_object('status', 'recorded', 'posts', linked);
end;
$function$;
alter function internal.record_video_cover(uuid,uuid,text,integer,text,integer,integer) owner to postgres;
revoke all on function internal.record_video_cover(uuid,uuid,text,integer,text,integer,integer) from public;
grant execute on function internal.record_video_cover(uuid,uuid,text,integer,text,integer,integer) to service_role;
