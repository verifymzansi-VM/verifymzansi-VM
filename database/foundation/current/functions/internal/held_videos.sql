-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.held_videos(p_posts uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := auth.uid(); staff boolean := false;
begin
  if actor is null then
    raise exception 'sign-in required' using errcode = '42501';
  end if;
  if p_posts is null or cardinality(p_posts) > 50 then
    raise exception 'up to 50 posts' using errcode = '22023';
  end if;
  begin
    perform internal.staff_actor('post:moderate');
    staff := true;
  exception when insufficient_privilege then
    staff := false;
  end;
  return coalesce((select jsonb_agg(jsonb_build_object('post_id', pm.post_id, 'object_key', m.object_key,
      'state', case when m.copy_attempt >= 3
        and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
        then 'failed' else 'processing' end) order by pm.post_id, pm.position)
    from private.post_media pm
    join private.posts p on p.id = pm.post_id
    join private.media_objects m on m.id = pm.object_id
    where pm.post_id = any (p_posts) and (staff or p.owner_id = actor)
      and m.kind = 'video' and m.state = 'ready' and m.copied_at is null
      and jsonb_typeof(m.video_facts->'problem') = 'string'), '[]'::jsonb);
end;
$function$;
alter function internal.held_videos(uuid[]) owner to postgres;
revoke all on function internal.held_videos(uuid[]) from public;
grant execute on function internal.held_videos(uuid[]) to authenticated;
