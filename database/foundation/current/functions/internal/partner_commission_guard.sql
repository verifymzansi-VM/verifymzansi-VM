-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.partner_commission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- An erasure unlinks the erased account from this kept record (20261116175757_close_and_erase_account.sql);
  -- nothing else may change with it.
  if tg_op = 'UPDATE' and coalesce(pg_catalog.current_setting('vm.erasure', true), '') <> '' then
    if internal.erasure_unlinks(to_jsonb(old), to_jsonb(new), array['referred_account_id']) then
      return new;
    end if;
  end if;
  -- A paid commission reversed later is taken off one payout, once
  -- (20261204101513_partner_programme.sql); nothing else changes with it.
  if old.status='reversed' then
    if old.paid_at is not null and old.recovered_payout_id is null and new.recovered_payout_id is not null
      and to_jsonb(new)-'recovered_payout_id' = to_jsonb(old)-'recovered_payout_id' then
      return new;
    end if;
    raise exception 'commission history is immutable' using errcode='23514';
  end if;
  if (new.id,new.partner_id,new.payment_id,new.payment_line_id,new.referred_account_id,new.base_cents,new.rate_bps,
      new.amount_cents,new.eligible_at,new.created_at) is distinct from (old.id,old.partner_id,old.payment_id,
      old.payment_line_id,old.referred_account_id,old.base_cents,old.rate_bps,old.amount_cents,old.eligible_at,
      old.created_at)
    or (old.status,new.status) not in(('pending','pending'),('pending','approved'),('pending','reversed'),
      ('approved','approved'),('approved','paid'),('approved','reversed'),('paid','paid'),('paid','reversed'))
    -- Only a payout pays a commission, and what it recorded never changes.
    or (old.status<>'paid' and new.status='paid' and new.payout_id is null)
    or (old.paid_at is not null and (new.paid_at,new.paid_by,new.paid_reference,new.payout_id)
      is distinct from (old.paid_at,old.paid_by,old.paid_reference,old.payout_id))
    or (old.paid_at is null and new.payout_id is not null and new.status<>'paid')
    or (old.paid_at is null and new.paid_at is not null and new.status<>'paid')
    or new.recovered_payout_id is not null then
    raise exception 'commission history is immutable' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.partner_commission_guard() owner to postgres;
revoke all on function internal.partner_commission_guard() from public;
