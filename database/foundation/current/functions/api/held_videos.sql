-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.held_videos(p_posts uuid[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.held_videos(p_posts)
$function$;
alter function api.held_videos(uuid[]) owner to postgres;
revoke all on function api.held_videos(uuid[]) from public;
grant execute on function api.held_videos(uuid[]) to authenticated;
