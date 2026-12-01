-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.customer_invoice_system_void_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- An added-slots invoice whose package ended, or the invoice of an account
  -- that was closed (internal.close_account_now).
  if not exists(select 1 from private.package_invoice_requests r where r.invoice_id = new.id and r.kind = 'add')
      and not (new.void_reason = 'The account was closed before the invoice was paid'
        and exists(select 1 from private.account_erasures e where e.user_id = new.account_id)) then
    raise exception 'only an added-slots invoice or a closed account''s invoice is voided without a staff member'
      using errcode='23514';
  end if;
  return new;
end;
$function$;
alter function internal.customer_invoice_system_void_guard() owner to postgres;
revoke all on function internal.customer_invoice_system_void_guard() from public;
