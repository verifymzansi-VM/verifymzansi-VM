-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.video_withheld_wanted(p_object_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select (exists (select 1 from private.frontend_content_hold_media hm
        join private.frontend_content_holds h on h.id = hm.hold_id
        where hm.object_id = p_object_id and h.released_at is null)
      or exists (select 1 from private.post_media pm
        join private.posts p on p.id = pm.post_id
        join private.frontend_content_holds h on h.post_id = coalesce(p.edit_of, p.id)
        where pm.object_id = p_object_id and h.released_at is null))
    and not exists (select 1 from private.post_media pm
        join private.public_eligible_posts e on e.id = pm.post_id
        where pm.object_id = p_object_id)
$function$;
alter function internal.video_withheld_wanted(uuid) owner to postgres;
revoke all on function internal.video_withheld_wanted(uuid) from public;
