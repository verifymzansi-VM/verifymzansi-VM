-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.audit_action_needs_payments(p_action text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The audit log entries shown only to staff with payments:view: money, and
  -- free, extra or restored posting places. Actions as the views name them.
  select p_action is null or p_action ~ ('^((payment|free_credit|lost_days|house_slot|slot_limit):'
    || '|partner:(commission|payout)_|organisation:invoice_|privacy:(credit_recorded|no_credit_due)$)');
$function$;
alter function internal.audit_action_needs_payments(text) owner to postgres;
revoke all on function internal.audit_action_needs_payments(text) from public;
