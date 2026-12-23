-- Reviewed rollback for updates/20261223093000_last_admin_rule_and_invoice_lookups.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the earlier bodies
-- of internal.staff_last_admin_guard and internal.get_staff_invoice_customer
-- byte for byte. The website needs no change. Lookups already recorded stay:
-- private.staff_account_lookups is append-only.
-- It refuses (55000) unless both functions have the update's body.
begin;
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.staff_last_admin_guard()');
  if body is null or body not in('93dda2731023d0d049e9d028b9481a55') then
    raise exception 'last admin rule and invoice lookups rollback precondition: internal.staff_last_admin_guard() is not the update''s body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.get_staff_invoice_customer(text)');
  if body is null or body not in('02bf833c18fd5c05cfa621ff54503242') then
    raise exception 'last admin rule and invoice lookups rollback precondition: internal.get_staff_invoice_customer(text) is not the update''s body (%)',coalesce(body,'absent')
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
    and (new.revoked_at is not null or new.role <> 'admin')
    and not exists (select 1 from private.staff_roles r where r.role = 'admin' and r.revoked_at is null and r.id <> old.id) then
    raise exception 'the last active administrator cannot be removed' using errcode = '23514';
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
  return result;
end;
$function$;
alter function internal.get_staff_invoice_customer(text) owner to postgres;
revoke all on function internal.get_staff_invoice_customer(text) from public, anon, authenticated, service_role;
grant execute on function internal.get_staff_invoice_customer(text) to authenticated;

commit;
