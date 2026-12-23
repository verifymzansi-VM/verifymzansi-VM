-- Staff audit log: entries from pages only admins open (23 December 2026).
--
-- internal.audit_action_needs_payments (full body): the entries both audit log
-- reads return only to staff with payments:view, which only admins hold, now
-- also include member invitations, social sharing, usage alerts, refused
-- institution registrations, organisation notes added, and changes of the ID
-- check and sign-up settings. It applies in the list, the total and every
-- filter. The page functions, the views and every other entry are unchanged.
--
-- Expand only: one replaced body; no table, command, argument, result, owner
-- or grant changes. It only reads records.
-- ORDER: after 20261223171000_complete_staff_audit_log.sql. The website needs
-- no change, before or after.
-- It refuses with 55000 unless the function has its reviewed body (or this
-- update's).
-- Read-only preflight: ../preflight/20261223192600_audit_log_admin_page_entries.check.sql.
-- Rollback: ../rollback/20261223192600_audit_log_admin_page_entries.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.audit_action_needs_payments(text)'));
begin
  if body is null or body not in('2fb26839e79bedf984b47e3ce646942e','25d0426e889d9e24c61955564a8b943d') then
    raise exception 'audit log admin page entries precondition: internal.audit_action_needs_payments(text) is not a reviewed body (%)',coalesce(body,'absent')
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
  -- free, extra or restored posting places. Since 20261223192600 also entries
  -- from pages only admins open; payments:view is held by admins only.
  -- Actions as the views name them.
  select p_action is null or p_action ~ ('^((payment|free_credit|lost_days|house_slot|slot_limit):'
    || '|partner:(commission|payout)_|organisation:invoice_|privacy:(credit_recorded|no_credit_due)$'
    || '|(member_invitation|social_share|cost_alarm|organisation_registration):'
    || '|(organisation:note_added|(identity_check|signup):mode_changed)$)');
$function$;
alter function internal.audit_action_needs_payments(text) owner to postgres;
revoke all on function internal.audit_action_needs_payments(text) from public, anon, authenticated, service_role;

commit;
