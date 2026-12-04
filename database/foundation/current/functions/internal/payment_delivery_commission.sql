-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.payment_delivery_commission(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; partner private.partners; first_paid timestamptz; vat integer; made integer := 0;
begin
  -- The one commission rule (20261204101513_partner_programme.sql): a
  -- delivered payment of a member account (never a sponsor invoice payment).
  select * into pay from private.payments p where p.id = p_payment_id;
  if not found or pay.status <> 'complete' or pay.fulfillment_status <> 'fulfilled' or pay.owner_id is null
    or pay.snapshot ? 'organisation_id' then
    return 0;
  end if;
  -- The member's partner: active (which needs the accepted agreement), not
  -- the member and sharing no accepted ID review with them.
  select p.* into partner from private.account_acquisitions a join private.partners p on p.id = a.partner_id
    where a.account_id = pay.owner_id;
  if not found or partner.status <> 'active' or internal.same_identity(partner.account_id, pay.owner_id) then
    return 0;
  end if;
  -- Only payments in the 12 months after the member's first payment; a
  -- refunded first payment still starts the window.
  select min(p.completed_at) into first_paid from private.payments p
    where p.owner_id = pay.owner_id and p.completed_at is not null;
  if pay.completed_at >= first_paid + interval '12 months' then return 0; end if;
  -- 20% of each amount excluding VAT (the payment's own VAT rate).
  vat := (coalesce(pay.snapshot->'merchant_invoice', internal.payment_invoice_config())->>'vat_rate_bps')::integer;
  if exists(select 1 from private.payment_lines l where l.payment_id = pay.id) then
    insert into private.partner_commissions(partner_id, payment_id, payment_line_id, referred_account_id, base_cents, rate_bps,
        amount_cents, eligible_at)
      select partner.id, pay.id, l.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from private.payment_lines l
      cross join lateral (select l.amount_cents - round(l.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      where l.payment_id = pay.id and l.status = 'open' order by l.line_number
      on conflict (payment_line_id) where payment_line_id is not null do nothing;
  else
    insert into private.partner_commissions(partner_id, payment_id, referred_account_id, base_cents, rate_bps, amount_cents,
        eligible_at)
      select partner.id, pay.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from (select pay.amount_cents - round(pay.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      on conflict (payment_id) where payment_line_id is null do nothing;
  end if;
  get diagnostics made = row_count;
  return made;
end;
$function$;
alter function internal.payment_delivery_commission(uuid) owner to postgres;
revoke all on function internal.payment_delivery_commission(uuid) from public;
