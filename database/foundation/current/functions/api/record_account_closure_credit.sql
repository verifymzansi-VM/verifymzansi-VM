-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.record_account_closure_credit(p_request uuid, p_decision text, p_refund_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.record_account_closure_credit(p_request, p_decision, p_refund_id, p_reason);
$function$;
alter function api.record_account_closure_credit(uuid,text,uuid,text) owner to postgres;
revoke all on function api.record_account_closure_credit(uuid,text,uuid,text) from public;
grant execute on function api.record_account_closure_credit(uuid,text,uuid,text) to authenticated;
