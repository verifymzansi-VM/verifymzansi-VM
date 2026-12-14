-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.social_share_terms_versions()
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select array['posting-v8', 'posting-v9']::text[];
$function$;
alter function internal.social_share_terms_versions() owner to postgres;
revoke all on function internal.social_share_terms_versions() from public;
