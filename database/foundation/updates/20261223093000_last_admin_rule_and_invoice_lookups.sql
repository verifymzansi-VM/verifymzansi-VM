-- Stricter last-admin rule, and a record of invoice customer lookups
-- (23 December 2026).
--
-- internal.staff_last_admin_guard (trigger staff_last_admin, full body): an
-- admin role ends only while another admin remains who can work: an active
-- admin role, an account in private.current_account_access and a verified
-- authenticator app, as internal.staff_actor requires. It counted any other
-- active admin role before. Changes that end an admin role are checked one at a
-- time, in a read committed transaction (the default). The refusal (23514 and
-- its message) is unchanged.
-- The trigger function stays security invoker. Only the database owner can
-- update private.staff_roles: internal.apply_frontend_staff_role runs inside
-- owner-run commands, and the owner already reads every relation used here. No
-- role gets new access.
--
-- internal.get_staff_invoice_customer (full body): each answered lookup adds
-- one row to private.staff_account_lookups (staff member and account, never the
-- email), as the account search does; the staff audit log already lists them.
-- Checks and returned fields are unchanged. A refused lookup or an unknown
-- email adds nothing.
--
-- Expand only: two replaced bodies; no table, command, argument, result, owner
-- or grant changes.
-- ORDER: apply first, then merge. The live website needs no change: it already
-- calls the lookup with POST and already words the refusal.
-- It refuses with 55000 unless both functions have their reviewed bodies (or
-- this update's).
-- Read-only preflight: ../preflight/20261223093000_last_admin_rule_and_invoice_lookups.check.sql.
-- Rollback: ../rollback/20261223093000_last_admin_rule_and_invoice_lookups.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.staff_last_admin_guard()');
  if body is null or body not in('437810f4331f32eccdd5a22b5231ba1a','93dda2731023d0d049e9d028b9481a55') then
    raise exception 'last admin rule and invoice lookups precondition: internal.staff_last_admin_guard() is not a reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.get_staff_invoice_customer(text)');
  if body is null or body not in('6a57d5ad1c9ab0ff8cd97c991afd38b7','02bf833c18fd5c05cfa621ff54503242') then
    raise exception 'last admin rule and invoice lookups precondition: internal.get_staff_invoice_customer(text) is not a reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.staff_last_admin_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if old.role = 'admin' and old.revoked_at is null
    and (new.revoked_at is not null or new.role <> 'admin') then
    -- One admin role ends at a time. The check below is a new statement, so
    -- after waiting here it sees what the earlier change committed; only read
    -- committed does.
    if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'end an admin role in a read committed transaction' using errcode = '55000';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.staff_roles:last_admin', 2408));
    -- Another admin must remain who can work now: the account and
    -- authenticator app conditions of internal.staff_actor.
    if not exists (select 1 from private.staff_roles r
        join private.current_account_access a on a.id = r.user_id
        where r.role = 'admin' and r.revoked_at is null and r.id <> old.id
          and exists (select 1 from auth.mfa_factors f where f.user_id = r.user_id
            and f.factor_type = 'totp' and f.status = 'verified')) then
      raise exception 'the last active administrator cannot be removed' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;
alter function internal.staff_last_admin_guard() owner to postgres;
revoke all on function internal.staff_last_admin_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.get_staff_invoice_customer(p_account_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; fingerprint text; result jsonb;
begin
  actor := internal.staff_actor('payments:refund');
  buyer := internal.invoice_customer_by_email(p_account_email);
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform internal.assert_staff_not_referrer(actor, buyer);
  fingerprint := internal.current_verified_identity(buyer);
  result := jsonb_build_object('customer_name', internal.profile_public_name(
      (select f.display_name from private.profiles f where f.account_id = buyer)),
    'id_reviewed', fingerprint is not null,
    'can_use_slots', exists(select 1 from private.current_account_access a where a.id = buyer),
    'slots_held', case when fingerprint is null then null
      else (internal.individual_slots_counted(fingerprint, buyer, null)->>'held')::integer end,
    'slot_limit', case when fingerprint is null then null else internal.individual_slot_limit(fingerprint) end);
  if internal.staff_actor('payments:refund') is distinct from actor then
    raise exception 'staff actor changed' using errcode='42501';
  end if;
  -- Who looked up which account, as internal.find_staff_account records it.
  -- Never the email; a refused or unknown lookup stops above.
  insert into private.staff_account_lookups (staff_id, account_id) values (actor, buyer);
  return result;
end;
$function$;
alter function internal.get_staff_invoice_customer(text) owner to postgres;
revoke all on function internal.get_staff_invoice_customer(text) from public, anon, authenticated, service_role;
grant execute on function internal.get_staff_invoice_customer(text) to authenticated;

commit;
