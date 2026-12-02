-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.video_is_held(p_object private.media_objects)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select p_object.kind = 'video' and p_object.copied_at is null
    and coalesce(p_object.video_facts @> '{"held": true}'::jsonb, false)
$function$;
alter function internal.video_is_held(private.media_objects) owner to postgres;
revoke all on function internal.video_is_held(private.media_objects) from public;
