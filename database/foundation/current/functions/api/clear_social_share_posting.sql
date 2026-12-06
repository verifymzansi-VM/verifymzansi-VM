-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.clear_social_share_posting(p_post_id uuid, p_platform text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.change_social_share_posting(p_post_id, p_platform, false);
$function$;
alter function api.clear_social_share_posting(uuid,text) owner to postgres;
revoke all on function api.clear_social_share_posting(uuid,text) from public;
grant execute on function api.clear_social_share_posting(uuid,text) to authenticated;
