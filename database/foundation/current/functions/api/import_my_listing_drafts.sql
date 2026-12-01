-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.import_my_listing_drafts(p_requests uuid[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.import_my_listing_drafts(p_requests);
$function$;
alter function api.import_my_listing_drafts(uuid[]) owner to postgres;
revoke all on function api.import_my_listing_drafts(uuid[]) from public;
grant execute on function api.import_my_listing_drafts(uuid[]) to authenticated;
