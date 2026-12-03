-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.get_organisation_report(p_org uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_organisation_report(p_org);
$function$;
alter function api.get_organisation_report(uuid) owner to postgres;
revoke all on function api.get_organisation_report(uuid) from public;
grant execute on function api.get_organisation_report(uuid) to authenticated;
