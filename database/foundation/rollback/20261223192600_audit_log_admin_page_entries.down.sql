-- Reviewed rollback for updates/20261223192600_audit_log_admin_page_entries.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the earlier list of
-- entries. No record changes, and the website needs no change. To undo
-- 20261223171000_complete_staff_audit_log.sql as well, run this file first.
-- It refuses (55000) unless the function has the update's body.
begin;
set local lock_timeout='5s';

do $$
declare body text:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.audit_action_needs_payments(text)'));
begin
  if body is null or body not in('25d0426e889d9e24c61955564a8b943d') then
    raise exception 'audit log admin page entries rollback precondition: internal.audit_action_needs_payments(text) is not the update''s body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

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
revoke all on function internal.audit_action_needs_payments(text) from public, anon, authenticated, service_role;

commit;
