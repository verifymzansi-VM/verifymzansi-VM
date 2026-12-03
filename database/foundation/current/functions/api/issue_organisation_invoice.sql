-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.issue_organisation_invoice(p_org uuid, p_places integer, p_term_days integer, p_purchase_order text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.issue_organisation_invoice(p_org,p_places,p_term_days,p_purchase_order,p_reason,p_request_id);
$function$;
alter function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) owner to postgres;
revoke all on function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) from public;
grant execute on function api.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) to authenticated;
