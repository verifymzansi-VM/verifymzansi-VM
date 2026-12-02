-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.requeue_video_copies()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.requeue_video_copies()
$function$;
alter function api.requeue_video_copies() owner to postgres;
revoke all on function api.requeue_video_copies() from public;
grant execute on function api.requeue_video_copies() to service_role;
