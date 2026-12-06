-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.set_my_post_social_share_choice(p_post uuid, p_granted boolean, p_wording_version text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.set_my_post_social_share_choice(p_post, p_granted, p_wording_version);
$function$;
alter function api.set_my_post_social_share_choice(uuid,boolean,text) owner to postgres;
revoke all on function api.set_my_post_social_share_choice(uuid,boolean,text) from public;
grant execute on function api.set_my_post_social_share_choice(uuid,boolean,text) to authenticated;
