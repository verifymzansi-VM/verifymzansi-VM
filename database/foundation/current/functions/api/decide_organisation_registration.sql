-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.decide_organisation_registration(p_registration uuid, p_decision text, p_reason text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.decide_organisation_registration(p_registration,p_decision,p_reason);
$function$;
alter function api.decide_organisation_registration(uuid,text,text) owner to postgres;
revoke all on function api.decide_organisation_registration(uuid,text,text) from public;
grant execute on function api.decide_organisation_registration(uuid,text,text) to authenticated;
