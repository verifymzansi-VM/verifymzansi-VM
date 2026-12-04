-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.staff_record_partner_payout(p_partner uuid, p_expected_cents bigint, p_reference text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.staff_record_partner_payout(p_partner,p_expected_cents,p_reference,p_reason,p_request_id);
$function$;
alter function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) owner to postgres;
revoke all on function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) from public;
grant execute on function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) to authenticated;
