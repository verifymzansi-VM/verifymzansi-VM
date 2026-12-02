-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.run_my_post_bulk_action(p_request uuid, p_action text, p_posts jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.run_my_post_bulk_action(p_request, p_action, p_posts);
$function$;
alter function api.run_my_post_bulk_action(uuid,text,jsonb) owner to postgres;
revoke all on function api.run_my_post_bulk_action(uuid,text,jsonb) from public;
grant execute on function api.run_my_post_bulk_action(uuid,text,jsonb) to authenticated;
