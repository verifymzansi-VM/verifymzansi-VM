-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.claim_video_copy_jobs(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.claim_video_copy_jobs(p_limit)
$function$;
alter function api.claim_video_copy_jobs(integer) owner to postgres;
revoke all on function api.claim_video_copy_jobs(integer) from public;
grant execute on function api.claim_video_copy_jobs(integer) to service_role;
