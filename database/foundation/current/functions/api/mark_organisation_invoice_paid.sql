-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.mark_organisation_invoice_paid(p_invoice uuid, p_bank_reference text, p_cleared_on text, p_reason text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.mark_organisation_invoice_paid(p_invoice,p_bank_reference,p_cleared_on,p_reason);
$function$;
alter function api.mark_organisation_invoice_paid(uuid,text,text,text) owner to postgres;
revoke all on function api.mark_organisation_invoice_paid(uuid,text,text,text) from public;
grant execute on function api.mark_organisation_invoice_paid(uuid,text,text,text) to authenticated;
