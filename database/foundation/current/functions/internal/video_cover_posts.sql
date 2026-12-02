-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.video_cover_posts(p_object_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select distinct p.id
  from private.post_media pm join private.posts p on p.id = pm.post_id
  where pm.object_id = p_object_id and pm.purpose = 'video' and p.status <> 'live'
    and not exists (select 1 from private.post_media x where x.post_id = p.id and x.purpose in ('cover', 'gallery'))
    and not exists (select 1 from private.posts e where e.edit_of = p.id)
$function$;
alter function internal.video_cover_posts(uuid) owner to postgres;
revoke all on function internal.video_cover_posts(uuid) from public;
